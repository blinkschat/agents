/** The dollar price of ETH, used only for display. Trades and limits always use ETH. */
const SOURCES: [string, (body: any) => unknown][] = [
  ['https://api.coinbase.com/v2/prices/ETH-USD/spot', b => b?.data?.amount],
  ['https://api.kraken.com/0/public/Ticker?pair=ETHUSD', b => Object.values<any>(b?.result ?? {})[0]?.c?.[0]],
]
const STALE = 10 * 60_000

export class EthPrice {
  private usd = 0
  private at = 0

  /** Zero when there is no recent price, so the app can fall back to ETH. */
  get value() { return Date.now() - this.at < STALE ? this.usd : 0 }

  async refresh() {
    for (const [url, read] of SOURCES) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8_000) })
        const n = Number(read(await res.json()))
        if (res.ok && Number.isFinite(n) && n > 0) { this.usd = n; this.at = Date.now(); return }
      } catch { /* try the next source */ }
    }
  }
}
