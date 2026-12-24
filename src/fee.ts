/**
 * The Blinks swap fee and the $BLINKS holder discounts. These are the only numbers that control them.
 * The fee is taken in ETH inside the trade itself, so a trade that fails pays nothing.
 */
type Hex = `0x${string}`
export interface Fee {
  /** Full fee on each buy and each sell, in hundredths of a percent. */
  bps: number
  /** Where fees go. No fee is charged while this is empty. */
  wallet: Hex | ''
  /** The $BLINKS token. There are no discounts while this is empty. */
  token: Hex | ''
  /** Whole tokens held in the trading wallet, and the percentage taken off the fee. Lowest first. */
  tiers: { hold: number; off: number }[]
}

export const FEE: Fee = {
  bps: 100,
  wallet: '0x50794b5dE71c616679c55AB2354B295E13477b6D',
  token: '0xE90BD87e80BB80d2BC20E013E11e93C9E28aA883',
  tiers: [{ hold: 1_000_000, off: 10 }, { hold: 5_000_000, off: 30 }, { hold: 10_000_000, off: 50 }],
}

/** The fee for someone holding this many $BLINKS. */
export function rate(fee: Fee, held: number): { bps: number; off: number } {
  if (!fee.wallet) return { bps: 0, off: 0 }
  const off = fee.token ? fee.tiers.reduce((best, t) => held >= t.hold ? Math.max(best, t.off) : best, 0) : 0
  return { bps: Math.round(fee.bps * (100 - off) / 100), off }
}

export const feeOf = (amount: bigint, bps: number) => amount * BigInt(bps) / 10_000n
