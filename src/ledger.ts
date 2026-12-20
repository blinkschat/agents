import { INFRA, POOL_MANAGER, type TransferLog } from './chain.ts'
import { SUPPLY } from './curve.ts'

/** The snipe window is three seconds, about 30 blocks. Wallets that got in then are "early". */
const EARLY_BLOCKS = 30n

/** Rebuilds holder balances and trade counts for one token from its Transfer events. */
export class Ledger {
  balances = new Map<string, bigint>()
  early = new Set<string>()
  buys = 0
  sells = 0
  private infra: Set<string>
  private creator: string
  private launchBlock: bigint

  constructor(creator: string, hook: string, launchBlock: bigint) {
    this.creator = creator.toLowerCase()
    this.launchBlock = launchBlock
    this.infra = new Set([...INFRA, hook].map(a => a.toLowerCase()))
  }

  apply(logs: TransferLog[]) {
    const pool = POOL_MANAGER.toLowerCase()
    for (const log of logs) {
      const from = log.from.toLowerCase(), to = log.to.toLowerCase()
      if (!this.infra.has(from)) this.balances.set(from, (this.balances.get(from) ?? 0n) - log.value)
      if (!this.infra.has(to)) {
        this.balances.set(to, (this.balances.get(to) ?? 0n) + log.value)
        if (log.block <= this.launchBlock + EARLY_BLOCKS && to !== this.creator) this.early.add(to)
      }
      if (from === pool && !this.infra.has(to)) this.buys++
      if (to === pool && !this.infra.has(from)) this.sells++
    }
  }

  stats() {
    const share = (v: bigint) => Number(v / 10n ** 12n) / 1e6 / SUPPLY
    const others: number[] = []
    let holders = 0, early = 0
    for (const [who, raw] of this.balances) {
      const s = share(raw)
      if (s < 1e-9) continue
      holders++
      if (who !== this.creator) others.push(s)
      if (this.early.has(who)) early += s
    }
    others.sort((a, b) => b - a)
    return {
      buys: this.buys, sells: this.sells, holders,
      creatorShare: Math.max(0, share(this.balances.get(this.creator) ?? 0n)),
      topHolderShare: others[0] ?? 0,
      topTenShare: others.slice(0, 10).reduce((a, b) => a + b, 0),
      earlyShare: early,
    }
  }
}
