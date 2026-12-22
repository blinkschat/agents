import type { Chain, RawLaunch, TransferLog } from './chain.ts'
import { Ledger } from './ledger.ts'
import type { Launch } from './types.ts'

const WEEK_BLOCKS = 4_800_000n
const BACKFILL_BLOCKS = 60_000n // about two hours
export const TRACK_MS = 2 * 60 * 60_000
const KEEP = 80
/** How long to wait before looking again for a held token whose launch was not found. */
const LOOKUP_RETRY_MS = 10 * 60_000

async function pool<T>(items: T[], size: number, work: (item: T) => Promise<void>) {
  const queue = [...items]
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item)
  }))
}

/** Watches Pons for launches and keeps their market and holder data fresh. */
export class Feed {
  launches = new Map<string, Launch>()
  block = 0
  lastSync = 0
  error = ''
  private ledgers = new Map<string, { ledger: Ledger; next: bigint }>()
  private pending: RawLaunch[] = []
  private failures = new Map<string, number>()
  private lookups = new Map<string, number>()
  private next = 0n
  private chain: Chain

  constructor(chain: Chain) { this.chain = chain }

  /** One pass: new launches first, then refresh whatever is young or held. */
  async sync(held: Set<string>) {
    const head = await this.chain.blockNumber()
    if (this.next === 0n) this.next = head - BACKFILL_BLOCKS
    if (head >= this.next) {
      this.pending.push(...await this.chain.launches(this.next, head))
      this.next = head + 1n
    }
    await this.recover(held, head)

    const fresh = this.pending
    this.pending = []
    await pool(fresh, 3, async raw => {
      try { await this.add(raw, head) } catch {
        const n = (this.failures.get(raw.token) ?? 0) + 1
        this.failures.set(raw.token, n)
        if (n < 4) this.pending.push(raw)
      }
    })

    const now = Date.now()
    const active = [...this.launches.values()].filter(l => held.has(l.token) || now - l.launchedAt < TRACK_MS)
    await this.refresh(active, head)

    this.trim(held)
    this.block = Number(head)
    this.lastSync = Date.now()
  }

  /**
   * After a restart the backfill only covers about two hours, so a position in an
   * older token would stop getting prices. Find the launch of each held token we
   * do not know yet and load it like a new one.
   */
  private async recover(held: Set<string>, head: bigint) {
    const now = Date.now()
    const waiting = new Set(this.pending.map(r => r.token.toLowerCase()))
    const missing = [...held].filter(t => !this.launches.has(t) && !waiting.has(t.toLowerCase()) && (this.lookups.get(t) ?? 0) <= now)
    const from = head > WEEK_BLOCKS ? head - WEEK_BLOCKS : 0n
    await pool(missing, 2, async token => {
      this.lookups.set(token, now + LOOKUP_RETRY_MS)
      try {
        const raw = await this.chain.launchOf(token as `0x${string}`, from, head)
        if (raw) { this.pending.push(raw); this.failures.delete(raw.token) }
      } catch { this.lookups.set(token, now + 30_000) }
    })
  }

  private async add(raw: RawLaunch, head: bigint) {
    const from = head > WEEK_BLOCKS ? head - WEEK_BLOCKS : 0n
    const [info, launchedAt, deployerLaunches] = await Promise.all([
      this.chain.describe(raw), this.chain.blockTime(raw.block), this.chain.launchesBy(raw.deployer, from, head),
    ])
    this.ledgers.set(raw.token, { ledger: new Ledger(raw.deployer, info.hook, raw.block), next: raw.block })
    this.launches.set(raw.token, {
      token: raw.token, deployer: raw.deployer, hook: info.hook, poolId: info.poolId,
      name: clean(info.name, 40), symbol: clean(info.symbol, 14) || 'UNNAMED',
      block: Number(raw.block), launchedAt, openTick: raw.startTick,
      tick: info.tick, liquidity: info.liquidity, hookFeeBps: info.hookFeeBps, creatorTaxBps: info.creatorTaxBps,
      deployerLaunches, buys: 0, sells: 0, holders: 0, creatorShare: 0, topHolderShare: 0, topTenShare: 0, earlyShare: 0, updatedAt: 0,
    })
  }

  /** Tokens already caught up share one log request. New ones load their own history first. */
  private async refresh(active: Launch[], head: bigint) {
    const entries = active.flatMap(l => { const e = this.ledgers.get(l.token); return e ? [{ l, e }] : [] })
    if (!entries.length) return
    const ready = entries.filter(x => x.e.next > BigInt(x.l.block))
    const fresh = entries.filter(x => x.e.next <= BigInt(x.l.block))
    const from = ready.reduce((a, x) => x.e.next < a ? x.e.next : a, head + 1n)
    const [markets, shared] = await Promise.all([
      this.chain.pools(entries.map(x => x.l.poolId)),
      this.chain.transfersOf(ready.map(x => x.l.token), from, head),
    ])
    const done = ({ l, e }: typeof entries[number], logs: TransferLog[]) => {
      const market = markets.get(l.poolId)
      e.ledger.apply(logs.filter(t => t.block >= e.next))
      if (head >= e.next) e.next = head + 1n
      if (market) Object.assign(l, market, e.ledger.stats(), { updatedAt: Date.now() })
    }
    for (const x of ready) done(x, shared.get(x.l.token.toLowerCase()) ?? [])
    let failed = 0
    await pool(fresh, 4, async x => { try { done(x, await this.chain.transfers(x.l.token, x.e.next, head)) } catch { failed++ } })
    if (markets.size === 0 || (failed && failed === entries.length)) throw new Error('Could not refresh any token from the RPC')
  }

  private trim(held: Set<string>) {
    const old = [...this.launches.values()].sort((a, b) => b.launchedAt - a.launchedAt).slice(KEEP)
    for (const l of old) if (!held.has(l.token)) { this.launches.delete(l.token); this.ledgers.delete(l.token) }
  }

  list() { return [...this.launches.values()].sort((a, b) => b.launchedAt - a.launchedAt) }
}

/** Names come from strangers. Keep plain printable text and cap the length. */
export function clean(text: string, max: number) {
  return text.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, '').replace(/[<>{}`\u2014]/g, '').trim().slice(0, max)
}
