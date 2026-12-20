import type { Config, Limits, ProviderId } from './types.ts'

export const PROVIDERS: Record<ProviderId, { label: string; baseUrl: string; model: string; needsKey: boolean }> = {
  none: { label: 'Rules only', baseUrl: '', model: '', needsKey: false },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-v4.1-flash', needsKey: true },
  phala: { label: 'Phala (private)', baseUrl: 'https://inference.phala.com/v1', model: 'deepseek/deepseek-flash-latest', needsKey: true },
  local: { label: 'Local model', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b', needsKey: false },
}

export const DEFAULT_LIMITS: Limits = {
  maxTradeEth: 0.02, maxOpenPositions: 3, dailyLossEth: 0.05,
  takeProfitPct: 80, stopLossPct: 25, maxHoldMinutes: 60, maxImpactPct: 5, slippagePct: 5,
}

/** Real money starts much smaller. */
export const DEFAULT_LIVE_LIMITS: Limits = { ...DEFAULT_LIMITS, maxTradeEth: 0.003, maxOpenPositions: 2, dailyLossEth: 0.005 }
/** Hard ceilings for real money that settings cannot pass. */
const LIVE_MAX: Partial<Limits> = { maxTradeEth: 0.05, maxOpenPositions: 5, dailyLossEth: 0.1 }

const RANGE: Record<keyof Limits, [number, number]> = {
  maxTradeEth: [0.001, 0.5], maxOpenPositions: [1, 10], dailyLossEth: [0.001, 1],
  takeProfitPct: [5, 1000], stopLossPct: [5, 90], maxHoldMinutes: [1, 1440], maxImpactPct: [0.5, 20], slippagePct: [1, 20],
}

export const defaults = (): Config => ({ provider: 'none', model: '', baseUrl: '', apiKey: '', maxCallsPerDay: 300, limits: { ...DEFAULT_LIMITS }, liveLimits: { ...DEFAULT_LIVE_LIMITS } })

/** Merges untrusted input over a config, dropping anything invalid. */
export function merge(base: Config, input: unknown): Config {
  const next: Config = { ...base, limits: { ...base.limits }, liveLimits: { ...base.liveLimits } }
  if (!input || typeof input !== 'object') return next
  const i = input as Record<string, unknown>
  if (typeof i.provider === 'string' && Object.hasOwn(PROVIDERS, i.provider)) {
    const provider = i.provider as ProviderId
    if (provider !== base.provider) {
      // A key belongs to one provider. Never carry it over to another.
      next.provider = provider
      next.apiKey = ''
      next.model = PROVIDERS[provider].model
      next.baseUrl = PROVIDERS[provider].baseUrl
    }
  }
  if (typeof i.model === 'string' && i.model.trim()) next.model = i.model.trim().slice(0, 120)
  if (typeof i.apiKey === 'string' && i.apiKey.trim()) next.apiKey = i.apiKey.trim().slice(0, 400)
  if (next.provider === 'local' && typeof i.baseUrl === 'string' && URL.canParse(i.baseUrl)) {
    const u = new URL(i.baseUrl)
    if (u.protocol === 'http:' || u.protocol === 'https:') next.baseUrl = u.href.replace(/\/$/, '')
  }
  if (typeof i.maxCallsPerDay === 'number' && Number.isFinite(i.maxCallsPerDay)) next.maxCallsPerDay = Math.round(Math.min(5000, Math.max(0, i.maxCallsPerDay)))
  clamp(next.limits, i.limits, {})
  clamp(next.liveLimits, i.liveLimits, LIVE_MAX)
  return next
}

function clamp(into: Limits, from: unknown, ceiling: Partial<Limits>) {
  if (!from || typeof from !== 'object') return
  for (const key of Object.keys(RANGE) as (keyof Limits)[]) {
    const v = (from as Record<string, unknown>)[key]
    if (typeof v !== 'number' || !Number.isFinite(v)) continue
    const n = Math.min(ceiling[key] ?? RANGE[key][1], Math.max(RANGE[key][0], v))
    into[key] = key === 'maxOpenPositions' ? Math.round(n) : n
  }
}
