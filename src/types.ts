export type AgentId = 'scout' | 'analyst' | 'risk' | 'trader'
export type Channel = 'trenches' | 'risk' | 'trades'
export type Verdict = 'trade' | 'pass' | 'veto'

export interface Message {
  id: number
  at: number
  agent: AgentId
  channel: Channel
  text: string
  token?: { address: string; symbol: string }
  hash?: string
  verdict?: Verdict
  confidence?: number
  source: 'model' | 'rules' | 'code'
}

/** A Pons v3 launch plus everything we derive from its onchain activity. */
export interface Launch {
  token: `0x${string}`
  deployer: `0x${string}`
  hook: `0x${string}`
  poolId: `0x${string}`
  name: string
  symbol: string
  block: number
  launchedAt: number
  openTick: number
  tick: number
  liquidity: number
  hookFeeBps: number
  creatorTaxBps: number
  deployerLaunches: number
  buys: number
  sells: number
  holders: number
  creatorShare: number
  topHolderShare: number
  topTenShare: number
  earlyShare: number
  updatedAt: number
}

export interface Position {
  token: `0x${string}`
  symbol: string
  tokens: number
  costEth: number
  openedAt: number
  valueEth: number
}

export interface Trade {
  at: number
  side: 'buy' | 'sell'
  token: string
  symbol: string
  tokens: number
  eth: number
  pnlEth?: number
  /** The Blinks fee, already included in the amounts above. */
  feeEth?: number
  hash?: string
  reason: string
}

export interface Limits {
  maxTradeEth: number
  maxOpenPositions: number
  dailyLossEth: number
  takeProfitPct: number
  stopLossPct: number
  maxHoldMinutes: number
  maxImpactPct: number
  slippagePct: number
}

/** Where trades happen: pretend money or the real wallet. Both enforce the limits in code. */
export interface Account {
  held(): Set<string>
  /** Why a buy is blocked, or an empty string. */
  blocked(l: Launch, lim: Limits): string
  buy(l: Launch, lim: Limits, reason: string): Trade | null | Promise<Trade | null>
}

export type ProviderId = 'none' | 'openrouter' | 'phala' | 'local'

export interface Config {
  provider: ProviderId
  model: string
  baseUrl: string
  apiKey: string
  maxCallsPerDay: number
  limits: Limits
  liveLimits: Limits
}
