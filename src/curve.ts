/**
 * Price math for a Pons v3 pool paired with native ETH.
 * ETH is currency0 and the token is currency1, so the pool tick falls as people buy.
 * Amounts are whole units; both sides have 18 decimals.
 */
export const SUPPLY = 1_000_000_000

const sqrtAt = (tick: number) => 1.0001 ** (tick / 2)

export interface Pool {
  tick: number
  openTick: number
  /** Raw Uniswap liquidity. */
  liquidity: number
  feeBps: number
}

export const priceEth = (tick: number) => 1.0001 ** -tick
export const marketCapEth = (tick: number) => priceEth(tick) * SUPPLY
export const multiple = (p: { tick: number; openTick: number }) => priceEth(p.tick) / priceEth(p.openTick)

export interface Quote { out: number; impactPct: number }

export function quoteBuy(pool: Pool, ethIn: number): Quote {
  if (!(ethIn > 0) || !(pool.liquidity > 0)) return { out: 0, impactPct: 0 }
  const L = pool.liquidity / 1e18
  const s0 = sqrtAt(pool.tick)
  const net = ethIn * (1 - pool.feeBps / 10_000)
  const s1 = 1 / (1 / s0 + net / L)
  return { out: L * (s0 - s1), impactPct: ((s0 / s1) ** 2 - 1) * 100 }
}

/** Selling stops at the opening price, because there is no ETH below it. */
export function quoteSell(pool: Pool, tokensIn: number): Quote {
  if (!(tokensIn > 0) || !(pool.liquidity > 0)) return { out: 0, impactPct: 0 }
  const L = pool.liquidity / 1e18
  const s0 = sqrtAt(pool.tick)
  const s1 = Math.min(s0 + tokensIn / L, Math.max(s0, sqrtAt(pool.openTick)))
  const gross = L * (1 / s0 - 1 / s1)
  return { out: gross * (1 - pool.feeBps / 10_000), impactPct: (1 - (s0 / s1) ** 2) * 100 }
}
