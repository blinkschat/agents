import { quoteBuy, quoteSell, type Pool } from './curve.ts'
import type { Account, Launch, Limits, Position, Trade } from './types.ts'

export const START_ETH = 1
/** Paper fills lose an extra 1% each way, the same as the full Blinks fee on real trades. */
const HAIRCUT = 0.99

export const poolOf = (l: Launch): Pool => ({ tick: l.tick, openTick: l.openTick, liquidity: l.liquidity, feeBps: l.hookFeeBps + l.creatorTaxBps })

export interface PaperState {
  cash: number
  positions: Position[]
  trades: Trade[]
  day: string
  dayStartEquity: number
}

/** A pretend account. Every limit is enforced here, in code, and no model can change it. */
export class Paper implements Account {
  state: PaperState
  constructor(state?: PaperState) {
    this.state = state ?? { cash: START_ETH, positions: [], trades: [], day: '', dayStartEquity: START_ETH }
  }

  equity() { return this.state.cash + this.state.positions.reduce((a, p) => a + p.valueEth, 0) }
  held() { return new Set<string>(this.state.positions.map(p => p.token)) }

  rollDay(now = Date.now()) {
    const day = new Date(now).toISOString().slice(0, 10)
    if (day !== this.state.day) { this.state.day = day; this.state.dayStartEquity = this.equity() }
  }

  dayPnl() { return this.equity() - this.state.dayStartEquity }

  mark(launches: Map<string, Launch>) {
    for (const p of this.state.positions) {
      const l = launches.get(p.token)
      if (l) p.valueEth = quoteSell(poolOf(l), p.tokens).out * HAIRCUT
    }
  }

  /** Returns why a buy is blocked, or an empty string. */
  blocked(l: Launch, lim: Limits): string {
    this.rollDay()
    if (this.dayPnl() <= -lim.dailyLossEth) return `Daily loss limit of ${lim.dailyLossEth} ETH reached`
    if (this.held().has(l.token)) return 'Already holding this token'
    if (this.state.positions.length >= lim.maxOpenPositions) return `Already at ${lim.maxOpenPositions} open positions`
    if (this.state.cash < lim.maxTradeEth) return 'Not enough cash'
    const q = quoteBuy(poolOf(l), lim.maxTradeEth)
    if (!(q.out > 0)) return 'No price available'
    if (q.impactPct > lim.maxImpactPct) return `Price impact ${q.impactPct.toFixed(1)}% is above the ${lim.maxImpactPct}% limit`
    return ''
  }

  buy(l: Launch, lim: Limits, reason: string): Trade {
    const why = this.blocked(l, lim)
    if (why) throw new Error(why)
    const eth = lim.maxTradeEth
    const tokens = quoteBuy(poolOf(l), eth).out * HAIRCUT
    this.state.cash -= eth
    const valueEth = quoteSell(poolOf(l), tokens).out * HAIRCUT
    this.state.positions.push({ token: l.token, symbol: l.symbol, tokens, costEth: eth, openedAt: Date.now(), valueEth })
    return this.record({ at: Date.now(), side: 'buy', token: l.token, symbol: l.symbol, tokens, eth, reason })
  }

  sell(token: string, reason: string): Trade {
    const i = this.state.positions.findIndex(p => p.token === token)
    if (i < 0) throw new Error('No such position')
    const [p] = this.state.positions.splice(i, 1)
    this.state.cash += p.valueEth
    return this.record({ at: Date.now(), side: 'sell', token, symbol: p.symbol, tokens: p.tokens, eth: p.valueEth, pnlEth: p.valueEth - p.costEth, reason })
  }

  /** Positions that hit an exit rule. */
  exits(lim: Limits, now = Date.now()) {
    return this.state.positions.flatMap(p => {
      const change = (p.valueEth / p.costEth - 1) * 100
      if (change >= lim.takeProfitPct) return [{ token: p.token, reason: `Take profit at +${lim.takeProfitPct}%` }]
      if (change <= -lim.stopLossPct) return [{ token: p.token, reason: `Stop loss at -${lim.stopLossPct}%` }]
      if (now - p.openedAt >= lim.maxHoldMinutes * 60_000) return [{ token: p.token, reason: `Held for ${lim.maxHoldMinutes} minutes` }]
      return []
    })
  }

  private record(t: Trade) {
    this.state.trades.push(t)
    if (this.state.trades.length > 500) this.state.trades.shift()
    return t
  }
}
