import { encodeFunctionData, formatEther, keccak256, parseAbiItem, parseEther, parseEventLogs, type TransactionReceipt } from 'viem'
import { CHAIN_ID, type Chain } from './chain.ts'
import { FEE, feeOf, rate, type Fee } from './fee.ts'
import { encodeSwap, erc20Abi, PERMIT2, permit2Abi, poolIdOf, poolKey, QUOTER, quoterAbi, ROUTER } from './swap.ts'
import type { Store } from './store.ts'
import type { Account, Launch, Limits, Position, Trade } from './types.ts'
import type { Wallet } from './wallet.ts'

type Hex = `0x${string}`
/** Amounts that must stay exact are kept as strings, because JSON has no big integers. */
export interface LivePosition extends Position { hook: Hex; raw: string; fails: number; retryAt: number }
interface Pending {
  kind: 'buy' | 'sell' | 'approve'
  hash: Hex
  signed: Hex
  nonce: number
  deadline: number
  token: Hex
  symbol: string
  hook: Hex
  eth: string
  raw: string
  reason: string
  feeBps?: number
}
interface LiveState { enabled: boolean; positions: LivePosition[]; trades: Trade[]; pending: Pending | null }

const FILE = 'live.json'
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')
/** ETH always left in the wallet so positions can be sold. */
export const GAS_RESERVE = parseEther('0.0005')
const DEADLINE_S = 90
const GRACE_MS = 60_000
const MAX_SLIPPAGE = 30
const eth = (wei: bigint) => Number(formatEther(wei))
const reverted = (e: unknown) => /revert/i.test(e instanceof Error ? `${e.name} ${e.message}` : '')

export type LiveEvent = { type: 'buy' | 'sell'; trade: Trade } | { type: 'note'; token?: { address: string; symbol: string }; text: string }

/**
 * Real trades on Robinhood Chain. One transaction at a time, and each one is saved to disk
 * before it is sent, so a crash can never lead to a forgotten or repeated trade.
 */
export class Live implements Account {
  state: LiveState
  balance = 0n
  /** Whole $BLINKS in the trading wallet, as last read from the chain. */
  blinks = 0
  readonly fee: Fee
  private chain: Chain
  private wallet: Wallet
  private store: Store
  private emit: (e: LiveEvent) => void
  private busy: Promise<unknown> = Promise.resolve()

  constructor(chain: Chain, wallet: Wallet, store: Store, emit: (e: LiveEvent) => void, fee: Fee = FEE) {
    this.fee = fee; this.chain = chain; this.wallet = wallet; this.store = store; this.emit = emit
    this.state = store.read<LiveState>(FILE) ?? { enabled: false, positions: [], trades: [], pending: null }
  }

  private save() { this.store.write(FILE, this.state, true) }
  private one<T>(work: () => Promise<T>): Promise<T> {
    const next = this.busy.then(work, work)
    this.busy = next.catch(() => {})
    return next
  }

  get unlocked() { return !!this.wallet.account }
  setEnabled(on: boolean) { this.state.enabled = on; this.save() }
  held() { return new Set<string>(this.state.positions.map(p => p.token)) }

  /** Today's realized result plus what open positions are up or down right now. */
  dayPnl(now = Date.now()) {
    const day = new Date(now).toISOString().slice(0, 10)
    const realized = this.state.trades.filter(t => new Date(t.at).toISOString().slice(0, 10) === day).reduce((a, t) => a + (t.pnlEth ?? 0), 0)
    return realized + this.state.positions.reduce((a, p) => a + p.valueEth - p.costEth, 0)
  }
  equity() { return eth(this.balance) + this.state.positions.reduce((a, p) => a + p.valueEth, 0) }

  blocked(l: Launch, lim: Limits): string {
    if (!this.state.enabled) return 'Live trading is off'
    if (!this.unlocked) return 'The wallet is locked'
    if (this.state.pending) return 'Waiting for the last transaction'
    if (this.dayPnl() <= -lim.dailyLossEth) return `Daily loss limit of ${lim.dailyLossEth} ETH reached`
    if (this.held().has(l.token)) return 'Already holding this token'
    if (this.state.positions.length >= lim.maxOpenPositions) return `Already at ${lim.maxOpenPositions} open positions`
    if (this.balance < parseEther(String(lim.maxTradeEth)) + GAS_RESERVE) return 'Not enough ETH in the wallet'
    if (poolIdOf(l.token, l.hook) !== l.poolId) return 'This pool has an unexpected shape'
    return ''
  }

  private async quote(token: Hex, hook: Hex, buy: boolean, amount: bigint): Promise<bigint> {
    const { result } = await this.chain.client.simulateContract({ address: QUOTER, abi: quoterAbi, functionName: 'quoteExactInputSingle', args: [{ poolKey: poolKey(token, hook), zeroForOne: buy, exactAmount: amount, hookData: '0x' }] })
    return result[0]
  }

  get rate() { return rate(this.fee, this.blinks) }

  /** Refreshes the balance, the holder discount and what each position would really sell for, after all fees. */
  async mark() {
    const address = this.wallet.address as Hex | ''
    if (!address) return
    const positions = [...this.state.positions]
    const { token } = this.fee
    const [balance, blinks, values] = await Promise.all([
      this.chain.client.getBalance({ address }),
      // If this read fails the last known discount stays, so it can never hold up an exit.
      token ? this.chain.client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [address] }).then(eth, () => this.blinks) : 0,
      Promise.all(positions.map(p => this.quote(p.token, p.hook, false, BigInt(p.raw)).catch(e => { if (reverted(e)) return 0n; throw e }))),
    ])
    this.balance = balance; this.blinks = blinks
    const { bps } = this.rate
    positions.forEach((p, i) => { p.valueEth = eth(values[i] - feeOf(values[i], bps)) })
  }

  exits(lim: Limits, now = Date.now()) {
    return this.state.positions.flatMap(p => {
      if (now < p.retryAt) return []
      const change = (p.valueEth / p.costEth - 1) * 100
      if (change >= lim.takeProfitPct) return [{ token: p.token, reason: `Take profit at +${lim.takeProfitPct}%` }]
      if (change <= -lim.stopLossPct) return [{ token: p.token, reason: `Stop loss at -${lim.stopLossPct}%` }]
      if (now - p.openedAt >= lim.maxHoldMinutes * 60_000) return [{ token: p.token, reason: `Held for ${lim.maxHoldMinutes} minutes` }]
      return []
    })
  }

  buy(l: Launch, lim: Limits, reason: string): Promise<Trade | null> {
    return this.one(async () => {
      const account = this.wallet.account
      if (account) this.balance = await this.chain.client.getBalance({ address: account.address })
      const why = this.blocked(l, lim)
      if (why) throw new Error(why)
      const amount = parseEther(String(lim.maxTradeEth))
      const fee = { bps: this.rate.bps, wallet: this.fee.wallet }, swapped = amount - feeOf(amount, fee.bps)
      // A tiny quote gives the current price with the same fees, so the gap between the two is price impact.
      const probe = swapped / 1000n
      const [out, small] = await Promise.all([this.quote(l.token, l.hook, true, swapped), this.quote(l.token, l.hook, true, probe)])
      if (out <= 0n || small <= 0n) throw new Error('No price available')
      const impact = (1 - Number(out) / (Number(small) * 1000)) * 100
      if (impact > lim.maxImpactPct) throw new Error(`Price impact ${impact.toFixed(1)}% is above the ${lim.maxImpactPct}% limit`)
      const deadline = Math.floor(Date.now() / 1000) + DEADLINE_S
      const data = encodeSwap(l.token, l.hook, true, amount, less(out, lim.slippagePct), BigInt(deadline), fee)
      const trade = await this.send({ kind: 'buy', token: l.token, symbol: l.symbol, hook: l.hook, eth: amount.toString(), raw: '0', reason, deadline, feeBps: fee.bps }, ROUTER, data, amount)
      // Approve now so a later exit needs one transaction instead of three. The exit checks again anyway.
      const p = this.state.positions.find(x => x.token === l.token)
      if (p) await this.approve(p, BigInt(p.raw), lim).catch(e => console.error('Approval will be retried at exit:', short(e)))
      return trade
    })
  }

  sell(token: string, reason: string, lim: Limits): Promise<Trade | null> {
    return this.one(async () => {
      const p = this.state.positions.find(x => x.token === token)
      if (!p) return null
      const account = this.wallet.account
      if (!account) throw new Error('Unlock the wallet to sell')
      if (this.state.pending) throw new Error('Waiting for the last transaction')
      try {
        const held = await this.chain.client.readContract({ address: p.token, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] })
        const amount = held < BigInt(p.raw) ? held : BigInt(p.raw)
        if (amount === 0n) {
          this.state.positions = this.state.positions.filter(x => x !== p); this.save()
          this.emit({ type: 'note', token: { address: p.token, symbol: p.symbol }, text: `${p.symbol} is no longer in the wallet, so I stopped tracking it.` })
          return null
        }
        await this.approve(p, amount, lim)
        const gross = await this.quote(p.token, p.hook, false, amount)
        const fee = { bps: this.rate.bps, wallet: this.fee.wallet }, out = gross - feeOf(gross, fee.bps)
        // Each failed exit accepts a little more slippage, up to a ceiling. Getting out matters more than the last percent.
        const slip = Math.min(Math.max(MAX_SLIPPAGE, lim.slippagePct), lim.slippagePct * 2 ** p.fails)
        const deadline = Math.floor(Date.now() / 1000) + DEADLINE_S
        const data = encodeSwap(p.token, p.hook, false, amount, less(out, slip), BigInt(deadline), fee)
        const trade = await this.send({ kind: 'sell', token: p.token, symbol: p.symbol, hook: p.hook, eth: '0', raw: amount.toString(), reason, deadline, feeBps: fee.bps }, ROUTER, data, 0n)
        return trade
      } catch (e) {
        if (!this.state.pending) this.failedExit(p, short(e))
        throw e
      }
    })
  }

  private failedExit(p: LivePosition, why: string) {
    p.fails++
    p.retryAt = Date.now() + Math.min(300_000, 5_000 * 2 ** p.fails)
    this.save()
    if (p.fails === 1 || p.fails % 5 === 0) this.emit({ type: 'note', token: { address: p.token, symbol: p.symbol }, text: `Could not sell ${p.symbol} yet. ${why}. I will keep trying.` })
  }

  /** Allows the router to move this position's tokens and nothing more. */
  private async approve(p: LivePosition, amount: bigint, lim: Limits) {
    const owner = this.wallet.account!.address, c = this.chain.client
    const now = Math.floor(Date.now() / 1000)
    const [toPermit, toRouter] = await Promise.all([
      c.readContract({ address: p.token, abi: erc20Abi, functionName: 'allowance', args: [owner, PERMIT2] }),
      c.readContract({ address: PERMIT2, abi: permit2Abi, functionName: 'allowance', args: [owner, p.token, ROUTER] }),
    ])
    const base = { kind: 'approve' as const, token: p.token, symbol: p.symbol, hook: p.hook, eth: '0', raw: '0', reason: '', deadline: now + DEADLINE_S }
    if (toPermit < amount) await this.send(base, p.token, encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [PERMIT2, amount] }), 0n)
    if (toRouter[0] < amount || toRouter[1] < now + DEADLINE_S * 2) {
      await this.send(base, PERMIT2, encodeFunctionData({ abi: permit2Abi, functionName: 'approve', args: [p.token, ROUTER, amount, now + lim.maxHoldMinutes * 60 + 86_400] }), 0n)
    }
  }

  private async send(what: Omit<Pending, 'hash' | 'signed' | 'nonce'>, to: Hex, data: Hex, value: bigint): Promise<Trade | null> {
    if (this.state.pending) throw new Error('Waiting for the last transaction')
    const account = this.wallet.account
    if (!account) throw new Error('The wallet is locked')
    const c = this.chain.client
    // Estimating runs the exact transaction first, so one that would fail is never sent.
    const [gas, block, nonce, chainId] = await Promise.all([
      c.estimateGas({ account: account.address, to, data, value }), c.getBlock(),
      c.getTransactionCount({ address: account.address, blockTag: 'pending' }), c.getChainId(),
    ])
    if (chainId !== CHAIN_ID) throw new Error('The RPC is on the wrong chain')
    if (this.wallet.account !== account) throw new Error('The wallet is locked')
    const signed = await account.signTransaction({ type: 'eip1559', chainId: CHAIN_ID, to, data, value, nonce, gas: gas * 13n / 10n, maxFeePerGas: (block.baseFeePerGas ?? 0n) * 3n, maxPriorityFeePerGas: 0n })
    const pending: Pending = { ...what, signed, nonce, hash: keccak256(signed) }
    this.state.pending = pending
    this.save()
    try { await c.sendRawTransaction({ serializedTransaction: signed }) } catch (e) {
      // It may still have reached the chain, so keep it pending and let settle() find out.
      console.error('Send result unclear:', short(e))
    }
    for (let i = 0; i < 40; i++) {
      const receipt = await this.receipt(pending.hash)
      if (receipt) return this.settle(pending, receipt)
      await new Promise(r => setTimeout(r, i < 10 ? 250 : 1000))
    }
    throw new Error('Sent, still waiting for the chain to confirm')
  }

  private async receipt(hash: Hex): Promise<TransactionReceipt | null> {
    try { return await this.chain.client.getTransactionReceipt({ hash }) } catch { return null }
  }

  /** Finishes a transaction left over from a slow network or a restart. */
  recover(): Promise<void> {
    return this.one(async () => {
      const p = this.state.pending
      if (!p) return
      const c = this.chain.client
      const receipt = await this.receipt(p.hash)
      if (receipt) { await this.settle(p, receipt); return }
      const used = await c.getTransactionCount({ address: this.wallet.address as Hex, blockTag: 'latest' })
      if (used > p.nonce) {
        // The nonce is spent, so a receipt must exist somewhere. Look once more before letting go.
        const late = await this.receipt(p.hash)
        if (late) { await this.settle(p, late); return }
        if (!p.deadline || Date.now() > p.deadline * 1000 + GRACE_MS) this.drop(p, 'was replaced by another transaction')
        return
      }
      if (p.deadline && Date.now() > p.deadline * 1000 + GRACE_MS) { this.drop(p, 'expired without going through'); return }
      await c.sendRawTransaction({ serializedTransaction: p.signed }).catch(() => {})
    })
  }

  private drop(p: Pending, why: string) {
    this.state.pending = null
    this.save()
    if (p.kind !== 'approve') this.emit({ type: 'note', token: { address: p.token, symbol: p.symbol }, text: `My ${p.kind} of ${p.symbol} ${why}. Check the wallet if the numbers look off.` })
  }

  /** Books what the chain says happened, not what was expected. */
  private async settle(p: Pending, r: TransactionReceipt): Promise<Trade | null> {
    const c = this.chain.client, me = this.wallet.address.toLowerCase()
    const gasEth = r.gasUsed * r.effectiveGasPrice
    const ok = r.status === 'success'
    const base = { at: Date.now(), token: p.token, symbol: p.symbol, hash: p.hash, reason: p.reason }
    const position = this.state.positions.find(x => x.token === p.token)

    if (p.kind === 'approve' || !ok) {
      const cost = eth(gasEth)
      if (position) position.costEth += cost
      else this.record({ ...base, side: p.kind === 'sell' ? 'sell' : 'buy', tokens: 0, eth: 0, pnlEth: -cost, reason: 'Transaction failed' })
      this.state.pending = null
      this.save()
      if (!ok) throw new Error(`The ${p.kind} was rejected by the chain and only gas was spent`)
      return null
    }

    const moved = parseEventLogs({ abi: [transfer], logs: r.logs }).filter(l => l.address.toLowerCase() === p.token.toLowerCase())
    const sum = (side: 'from' | 'to') => moved.filter(l => l.args[side].toLowerCase() === me).reduce((a, l) => a + l.args.value, 0n)
    let trade: Trade
    if (p.kind === 'buy') {
      const raw = sum('to') - sum('from')
      const costEth = eth(BigInt(p.eth) + gasEth)
      this.state.positions.push({ token: p.token, symbol: p.symbol, hook: p.hook, raw: raw.toString(), tokens: eth(raw), costEth, valueEth: eth(BigInt(p.eth)), openedAt: Date.now(), fails: 0, retryAt: 0 })
      trade = { ...base, side: 'buy', tokens: eth(raw), eth: eth(BigInt(p.eth)), feeEth: eth(feeOf(BigInt(p.eth), p.feeBps ?? 0)) }
    } else {
      // Read the received ETH from the balance change in that block, adding back the gas it paid.
      const at = (blockNumber: bigint) => c.getBalance({ address: this.wallet.address as Hex, blockNumber })
      let got: bigint
      try {
        const [after, before] = await Promise.all([at(r.blockNumber), at(r.blockNumber - 1n)])
        got = after - before + gasEth
      } catch (e) {
        // Some RPCs forget old balances. After a while, book the last known value instead of waiting forever.
        if (Date.now() < p.deadline * 1000 + 5 * GRACE_MS) throw e
        got = parseEther((position?.valueEth ?? 0).toFixed(18))
      }
      const raw = sum('from')
      const left = position ? BigInt(position.raw) - raw : 0n
      const share = position && BigInt(position.raw) > 0n ? Number(raw) / Number(BigInt(position.raw)) : 1
      const cost = (position?.costEth ?? 0) * Math.min(1, share)
      if (position && left > 0n) { position.raw = left.toString(); position.tokens = eth(left); position.costEth -= cost }
      else this.state.positions = this.state.positions.filter(x => x !== position)
      trade = { ...base, side: 'sell', tokens: eth(raw), eth: eth(got), pnlEth: eth(got - gasEth) - cost, feeEth: eth(got) * (p.feeBps ?? 0) / (10_000 - (p.feeBps ?? 0)) }
    }
    this.record(trade)
    this.state.pending = null
    this.save()
    this.emit({ type: p.kind, trade })
    return trade
  }

  private record(t: Trade) {
    this.state.trades.push(t)
    if (this.state.trades.length > 500) this.state.trades.shift()
  }
}

const less = (amount: bigint, pct: number) => amount * BigInt(Math.round((100 - pct) * 100)) / 10_000n
export const short = (e: unknown) => ((e as { shortMessage?: string })?.shortMessage ?? (e instanceof Error ? e.message : 'Unknown problem')).split('\n')[0].replace(/https?:\/\/\S+/g, 'the RPC').replace(/\.$/, '').slice(0, 160)
