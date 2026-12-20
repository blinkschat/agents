import type { Launch } from './types.ts'

export interface Check { id: string; ok: boolean; text: string }

const pct = (n: number) => `${(n * 100).toFixed(1)}%`

/** Hard checks. One failure vetoes the trade, whatever any model says. */
export function runChecks(l: Launch): Check[] {
  return [
    { id: 'tax', ok: l.creatorTaxBps <= 300, text: `Creator tax is ${l.creatorTaxBps / 100}%` },
    { id: 'creator', ok: l.creatorShare <= 0.1, text: `Creator holds ${pct(l.creatorShare)} of supply` },
    { id: 'whale', ok: l.topHolderShare <= 0.08, text: `Largest other holder has ${pct(l.topHolderShare)}` },
    { id: 'topten', ok: l.topTenShare <= 0.35, text: `Top ten hold ${pct(l.topTenShare)}` },
    { id: 'early', ok: l.earlyShare <= 0.2, text: `Wallets from the first 3 seconds hold ${pct(l.earlyShare)}` },
    { id: 'sellable', ok: l.sells >= 3, text: `${l.sells === 1 ? '1 sell has' : `${l.sells} sells have`} gone through` },
    { id: 'serial', ok: l.deployerLaunches <= 3, text: `Creator launched ${l.deployerLaunches} token${l.deployerLaunches === 1 ? '' : 's'} in the past week` },
  ]
}
