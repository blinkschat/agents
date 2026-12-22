import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { encodeAbiParameters, encodeEventTopics, parseAbi, parseEther } from 'viem'
import worker, { Gate, LIMIT, refuse } from '../rpc/worker.ts'
import type { Chain } from '../src/chain.ts'
import { DEFAULT_LIVE_LIMITS, defaults, merge } from '../src/config.ts'
import { FEE, feeOf, rate, type Fee } from '../src/fee.ts'
import { Live, type LiveEvent } from '../src/live.ts'
import { Store } from '../src/store.ts'
import { encodeSwap, poolIdOf, ROUTER } from '../src/swap.ts'
import type { Launch } from '../src/types.ts'
import { Wallet } from '../src/wallet.ts'

type Hex = `0x${string}`
const TOKEN = '0x1111111111111111111111111111111111111111', HOOK = '0x2222222222222222222222222222222222222222', OTHER = '0x3333333333333333333333333333333333333333'
const BLINKS = '0x4444444444444444444444444444444444444444', PAY = '0x5555555555555555555555555555555555555555'
const PASS = 'a test passphrase', lim = DEFAULT_LIVE_LIMITS, GAS = 100_000n * 20_000_000n
const launch = (over: Partial<Launch> = {}) => ({ token: TOKEN, hook: HOOK, poolId: poolIdOf(TOKEN, HOOK), symbol: 'TEST', ...over }) as Launch
const dirs: string[] = []
after(() => dirs.forEach(d => rmSync(d, { recursive: true, force: true })))
const folder = () => { const d = mkdtempSync(join(tmpdir(), 'blinks-')); dirs.push(d); return d }

/** A tiny pretend chain: 1 ETH buys 1000 tokens, and it can fail in chosen ways. */
function fakeChain() {
  const s = { eth: parseEther('0.1'), tokens: 0n, nonce: 0, sent: [] as Hex[], receipts: new Map<Hex, unknown>(), confirm: true, revert: false, onSend: () => {}, rate: 1000n, impact: 0n, fee: 0n, paid: 0n, blinks: 0n, blinksDown: false, history: new Map<bigint, bigint>(), block: 10n, owner: '' as Hex, allowance: 2n ** 159n }
  const abi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)'])
  const log = (from: Hex, to: Hex, value: bigint) => ({ address: TOKEN, data: encodeAbiParameters([{ type: 'uint256' }], [value]), topics: encodeEventTopics({ abi, eventName: 'Transfer', args: { from, to } }), logIndex: 0 })
  const mine = async (signed: Hex) => {
    const { parseTransaction, keccak256 } = await import('viem')
    const tx = parseTransaction(signed), hash = keccak256(signed)
    if (s.receipts.has(hash)) return
    s.history.set(s.block, s.eth); s.block++; s.nonce++; s.eth -= GAS
    const logs: unknown[] = []
    if (!s.revert && tx.to?.toLowerCase() === ROUTER.toLowerCase()) {
      if (tx.value) { const cut = tx.value * s.fee / 10_000n, out = (tx.value - cut) * s.rate; s.paid += cut; s.eth -= tx.value; s.tokens += out; logs.push(log(OTHER, s.owner, out)) } else { const n = s.tokens; s.tokens = 0n; const cut = n / s.rate * s.fee / 10_000n; s.paid += cut; s.eth += n / s.rate - cut; logs.push(log(s.owner, OTHER, n)) }
    }
    s.history.set(s.block, s.eth)
    s.receipts.set(hash, { status: s.revert ? 'reverted' : 'success', logs, gasUsed: 100_000n, effectiveGasPrice: 20_000_000n, blockNumber: s.block })
  }
  const client = {
    getBalance: async (o: { blockNumber?: bigint }) => o.blockNumber === undefined ? s.eth : s.history.get(o.blockNumber)!,
    getChainId: async () => 4663, getBlock: async () => ({ baseFeePerGas: 20_000_000n }), estimateGas: async () => 100_000n, getTransactionCount: async () => s.nonce,
    simulateContract: async (o: { args: [{ zeroForOne: boolean; exactAmount: bigint }] }) => { const { zeroForOne: buy, exactAmount: n } = o.args[0]; return { result: [buy ? n * s.rate * (n > parseEther('0.001') ? 100n - s.impact : 100n) / 100n : n / s.rate] } },
    readContract: async (o: { address: string; functionName: string; args: unknown[] }) => o.address === BLINKS ? (() => { if (s.blinksDown) throw new Error('down'); return s.blinks })() : o.functionName === 'balanceOf' ? s.tokens : o.args.length === 3 ? [s.allowance, 2 ** 40, 0] : s.allowance,
    sendRawTransaction: async ({ serializedTransaction: t }: { serializedTransaction: Hex }) => { s.sent.push(t); s.onSend(); if (s.confirm) await mine(t) },
    getTransactionReceipt: async ({ hash }: { hash: Hex }) => { const r = s.receipts.get(hash); if (!r) throw new Error('not found'); return r },
  }
  return { s, mine, chain: { client } as unknown as Chain }
}

const base = folder(), first = new Wallet(new Store(base)); await first.create(PASS)
async function setup(fee: Fee = { ...FEE, wallet: '', token: '' }) {
  const dir = folder(), store = new Store(dir), wallet = new Wallet(store), f = fakeChain(), events: LiveEvent[] = []
  store.write('wallet.json', JSON.parse(readFileSync(join(base, 'wallet.json'), 'utf8')))
  wallet.account = first.account
  f.s.owner = first.account!.address
  const live = new Live(f.chain, wallet, store, e => events.push(e), fee)
  live.setEnabled(true); await live.mark()
  return { ...f, dir, store, wallet, live, events }
}

test('the wallet file never holds the plain key and needs the right passphrase', async () => {
  const key = await first.reveal(PASS), file = readFileSync(join(base, 'wallet.json'), 'utf8')
  assert.ok(!file.includes(key.slice(2)) && !file.includes(PASS))
  assert.equal(statSync(join(base, 'wallet.json')).mode & 0o777, 0o600)
  const again = new Wallet(new Store(base))
  await assert.rejects(again.unlock('wrong passphrase'), /Wrong passphrase/); assert.equal(again.account, null)
  await assert.rejects(again.create(PASS), /already exists/)
  await assert.rejects(new Wallet(new Store(folder())).create('short'), /at least/)
})

test('a real buy and sell are booked from what the chain reports, gas included', async () => {
  const { live, s, events } = await setup(), start = s.eth
  await live.buy(launch(), lim, 'x')
  assert.equal(live.state.positions.length, 1); assert.equal(live.state.positions[0].raw, (parseEther('0.003') * 1000n).toString())
  s.rate = 500n
  await live.mark(); assert.match(live.exits(lim)[0].reason, /Take profit/)
  const t = await live.sell(TOKEN, 'x', lim)
  assert.equal(live.state.positions.length, 0); assert.equal(live.state.pending, null)
  assert.ok(Math.abs(t!.pnlEth! - Number(s.eth - start) / 1e18) < 1e-12)
  assert.deepEqual(events.map(e => e.type), ['buy', 'sell'])
})

test('holders pay less, by tier, and nothing is charged until a fee wallet is set', () => {
  const f: Fee = { ...FEE, wallet: PAY, token: BLINKS }, [a, b, c] = f.tiers
  assert.deepEqual([0, a.hold - 1, a.hold, b.hold - 1, b.hold, c.hold - 1, c.hold, c.hold * 9].map(n => rate(f, n).bps), [100, 100, 90, 90, 70, 70, 50, 50])
  assert.equal(rate({ ...f, token: '' }, c.hold).bps, 100); assert.equal(rate({ ...f, wallet: '' }, 0).bps, 0)
  assert.equal(encodeSwap(TOKEN, HOOK, true, 100n, 1n, 9n, { bps: 100, wallet: '' }), encodeSwap(TOKEN, HOOK, true, 100n, 1n, 9n))
})

test('the fee is paid in ETH on both sides, and the books match the wallet exactly', async () => {
  const { live, s } = await setup({ ...FEE, wallet: PAY, token: BLINKS }), start = s.eth
  s.blinks = parseEther(String(FEE.tiers[1].hold)); s.fee = 70n; await live.mark()
  const buy = await live.buy(launch(), lim, 'x'), spend = parseEther('0.003')
  assert.equal(buy!.eth, 0.003); assert.equal(buy!.feeEth, Number(feeOf(spend, 70)) / 1e18)
  assert.equal(live.state.positions[0].raw, ((spend - feeOf(spend, 70)) * 1000n).toString())
  await live.mark(); assert.ok(Math.abs(live.state.positions[0].valueEth - 0.003 * .993 ** 2) < 1e-12, 'shown value is after the exit fee')
  const sell = await live.sell(TOKEN, 'x', lim)
  assert.ok(Math.abs(sell!.pnlEth! - Number(s.eth - start) / 1e18) < 1e-12)
  assert.ok(Math.abs(buy!.feeEth! + sell!.feeEth! - Number(s.paid) / 1e18) < 1e-12)
})

test('a failed holder check keeps the last discount and never holds up an exit', async () => {
  const { live, s } = await setup({ ...FEE, wallet: PAY, token: BLINKS })
  s.blinks = parseEther(String(FEE.tiers[2].hold)); s.fee = 50n; await live.mark(); await live.buy(launch(), lim, 'x')
  s.blinksDown = true; await live.mark(); assert.equal(live.rate.bps, 50)
  await live.sell(TOKEN, 'x', lim); assert.equal(live.state.positions.length, 0)
})

test('every trade is on disk before it is sent', async () => {
  const { live, s, dir } = await setup(); let saved: { pending: { kind: string } | null } | undefined
  s.onSend = () => { saved ??= JSON.parse(readFileSync(join(dir, 'live.json'), 'utf8')) }
  await live.buy(launch(), lim, 'x')
  assert.equal(saved?.pending?.kind, 'buy')
})

test('after a crash the trade is picked up once and never repeated', async () => {
  const { live, s, mine, chain, wallet, store } = await setup()
  s.confirm = false
  let crash!: () => void; const crashed = new Promise<void>(r => { crash = r }); s.onSend = crash
  void live.buy(launch(), lim, 'x').catch(() => {}); await crashed
  const restarted = new Live(chain, wallet, store, () => {})
  assert.match(restarted.blocked(launch(), lim), /last transaction/)
  s.onSend = () => {}; await restarted.recover(); assert.equal(restarted.state.positions.length, 0)
  await mine(s.sent[0]); await restarted.recover(); await restarted.recover()
  assert.equal(restarted.state.positions.length, 1); assert.equal(restarted.state.trades.length, 1)
  assert.equal(new Set(s.sent).size, 1, 'only the same signed transaction was ever sent')
})

test('a rejected buy books only the gas, and an expired one is dropped', async () => {
  const a = await setup(); a.s.revert = true
  await assert.rejects(a.live.buy(launch(), lim, 'x'), /rejected/)
  assert.equal(a.live.state.positions.length, 0); assert.ok(a.live.dayPnl() < 0 && a.live.dayPnl() > -0.0001)
  const b = await setup()
  b.live.state.pending = { kind: 'buy', hash: '0xaa', signed: '0xbb', nonce: 0, deadline: 1, token: TOKEN, symbol: 'TEST', hook: HOOK, eth: '1', raw: '0', reason: '' }
  await b.live.recover(); assert.equal(b.live.state.pending, null); assert.equal(b.s.sent.length, 0)
})

test('real buys are refused when off, locked, poor, at a loss, oddly shaped or too expensive', async () => {
  const { live, wallet, s } = await setup(), l = launch()
  assert.equal(live.blocked(l, lim), '')
  assert.match(live.blocked(launch({ poolId: '0x01' }), lim), /unexpected shape/)
  live.state.trades.push({ at: Date.now(), side: 'sell', token: 'x', symbol: 'x', tokens: 1, eth: 0, pnlEth: -1, reason: '' }); assert.match(live.blocked(l, lim), /Daily loss/); live.state.trades = []
  s.impact = 50n; await assert.rejects(live.buy(l, lim, 'x'), /impact/); s.impact = 0n
  s.eth = parseEther('0.003'); await assert.rejects(live.buy(l, lim, 'x'), /Not enough/); s.eth = parseEther('0.1'); await live.mark()
  const { account } = wallet; wallet.lock(); await assert.rejects(live.buy(l, lim, 'x'), /locked/); wallet.account = account
  live.setEnabled(false); await assert.rejects(live.buy(l, lim, 'x'), /off/)
  assert.equal(s.sent.length, 0)
})

test('a failed exit backs off, keeps the position and tries again', async () => {
  const { live, s } = await setup(); await live.buy(launch(), lim, 'x')
  s.revert = true; s.rate = 2000n; await live.mark(); assert.match(live.exits(lim)[0].reason, /Stop loss/)
  await assert.rejects(live.sell(TOKEN, 'x', lim)); assert.equal(live.state.positions.length, 1); assert.equal(live.exits(lim).length, 0)
  s.revert = false; await live.sell(TOKEN, 'x', lim); assert.equal(live.state.positions.length, 0)
})

test('real money limits have their own ceilings, and old settings files still load', () => {
  const c = merge(defaults(), { limits: { maxTradeEth: 99 }, liveLimits: { maxTradeEth: 99, dailyLossEth: 99 } })
  assert.equal(c.limits.maxTradeEth, 0.5); assert.equal(c.liveLimits.maxTradeEth, 0.05); assert.equal(c.liveLimits.dailyLossEth, 0.1)
  assert.equal(merge(defaults(), { limits: { maxTradeEth: 0.1 } }).liveLimits.maxTradeEth, 0.003)
})

test('the shared RPC allows only what Blinks needs and never leaks its key', async () => {
  assert.equal(refuse({ method: 'eth_call', params: [] }), '')
  assert.ok(refuse({ method: 'debug_traceTransaction', params: [] })); assert.ok(refuse({ method: 'eth_getLogs', params: [{ fromBlock: '0x0', toBlock: '0x1' }] }))
  assert.ok(refuse({ method: 'eth_getLogs', params: [{ address: TOKEN, fromBlock: '0x0', toBlock: 'latest' }] }))
  const secret = 'not-a-real-key-123', real = globalThis.fetch
  const gates = new Map<unknown, Gate>()
  const GATE = { idFromName: (n: string) => n, get: (id: unknown) => { if (!gates.has(id)) gates.set(id, new Gate()); return gates.get(id)! } }
  const env = () => ({ UPSTREAM_RPC_URL: `https://upstream.example/v2/${secret}`, GATE })
  const post = (body: string, e: Parameters<typeof worker.fetch>[1] = env(), ip = '1.1.1.1') => worker.fetch(new Request('https://rpc.blinks.chat', { method: 'POST', body, headers: { 'cf-connecting-ip': ip } }), e)
  const call = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId"}'
  try {
    globalThis.fetch = async () => new Response('{"jsonrpc":"2.0","id":1,"result":"0x1237"}'); assert.match(await (await post(call)).text(), /0x1237/)
    globalThis.fetch = async () => new Response(`{"error":"bad key ${secret}"}`); const r = await post(call); assert.equal(r.status, 502); assert.ok(!(await r.text()).includes(secret))
    globalThis.fetch = async () => { throw new Error(`failed https://upstream.example/v2/${secret}`) }; assert.ok(!(await (await post(call)).text()).includes(secret))
    assert.equal((await post('nope')).status, 400)
    globalThis.fetch = async () => new Response('{"jsonrpc":"2.0","id":1,"result":"0x1237"}')
    for (let i = 0; i < LIMIT; i++) await post(call, env(), '2.2.2.2')
    const over = await post(call, env(), '2.2.2.2'); assert.equal(over.status, 429); assert.ok(Number(over.headers.get('retry-after')) > 0)
    assert.equal((await post(call, env(), '3.3.3.3')).status, 200)
    const broken = { ...env(), GATE: { idFromName: () => 0, get: () => ({ fetch: async () => { throw new Error('down') } }) } }; assert.equal((await post(call, broken)).status, 503)
    assert.equal((await post(`[${Array(21).fill(call)}]`)).status, 400); assert.equal((await post(call, { GATE })).status, 503)
  } finally { globalThis.fetch = real }
})
