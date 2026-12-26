import { Agents, MIN_HOLDERS } from './agents.ts'
import { AWAKE_TICK_MS, KeepAwake, SleepWatch, sleptText } from './awake.ts'
import { Chain } from './chain.ts'
import { runChecks } from './checks.ts'
import { merge, defaults, PROVIDERS } from './config.ts'
import { marketCapEth, multiple } from './curve.ts'
import { Feed } from './feed.ts'
import { Live, short, type LiveEvent } from './live.ts'
import { Model } from './llm.ts'
import { Paper, START_ETH, type PaperState } from './paper.ts'
import { EthPrice } from './price.ts'
import type { Store } from './store.ts'
import type { Config, Message } from './types.ts'
import { Wallet } from './wallet.ts'

const pct = (bps: number) => `${bps / 100}%`
/** Account value over the last day, one point every five minutes: [time, ETH]. */
type Curve = [number, number][]
interface Saved { messages: Message[]; paper: PaperState; paused: boolean; curve?: { paper: Curve; live: Curve } }

const ENV_KEY: Record<string, string | undefined> = { openrouter: process.env.OPENROUTER_API_KEY, phala: process.env.PHALA_AI_API_KEY }

export class App {
  config: Config
  messages: Message[]
  paused: boolean
  paper: Paper
  curve: { paper: Curve; live: Curve }
  model = new Model()
  price = new EthPrice()
  wallet: Wallet
  live: Live
  feed: Feed
  agents: Agents
  private chain: Chain
  private store: Store
  private listeners = new Set<() => void>()
  private timer: NodeJS.Timeout | undefined
  private nextId: number

  constructor(store: Store, chain = new Chain()) {
    this.store = store
    this.chain = chain
    this.config = merge(defaults(), store.read('config.json'))
    const saved = store.read<Saved>('state.json')
    this.messages = saved?.messages ?? []
    this.paused = saved?.paused ?? false
    this.paper = new Paper(saved?.paper)
    this.curve = saved?.curve ?? { paper: [], live: [] }
    this.nextId = (this.messages.at(-1)?.id ?? 0) + 1
    this.feed = new Feed(chain)
    this.wallet = new Wallet(store)
    this.live = new Live(chain, this.wallet, store, e => this.report(e))
    this.agents = new Agents({
      config: () => this.effective(), model: this.model,
      account: () => this.live.state.enabled ? this.live : this.paper, live: () => this.live.state.enabled,
      say: m => this.say(m), changed: () => this.changed(), paused: () => this.paused,
    })
  }

  /** Keys from the environment are used in memory and never written to disk. */
  effective(): Config { return { ...this.config, apiKey: this.config.apiKey || ENV_KEY[this.config.provider] || '' } }

  onChange(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }

  private changed() {
    this.timer ??= setTimeout(() => {
      this.timer = undefined
      this.save()
      for (const fn of this.listeners) fn()
    }, 100)
  }

  save() { this.store.write('state.json', { messages: this.messages, paper: this.paper.state, paused: this.paused, curve: this.curve } satisfies Saved) }

  private plot(curve: Curve, value: number, now = Date.now()) {
    if (now - (curve.at(-1)?.[0] ?? 0) < 5 * 60_000) return
    curve.push([now, +value.toFixed(6)])
    while (curve[0][0] < now - 24 * 3_600_000) curve.shift()
  }

  say(m: Omit<Message, 'id' | 'at'>) {
    this.messages.push({ ...m, id: this.nextId++, at: Date.now() })
    if (this.messages.length > 400) this.messages.splice(0, this.messages.length - 400)
    this.changed()
  }

  async run() {
    this.paper.rollDay()
    void this.loop(6_000, () => this.sync())
    void this.loop(3_000, () => this.discuss())
    void this.loop(4_000, () => this.guard())
    void this.loop(60_000, () => this.price.refresh())
    const watch = new SleepWatch()
    void this.loop(AWAKE_TICK_MS, async () => this.rest(watch))
  }

  /** Keeps the computer awake while tokens are held, and says so if it slept anyway. */
  private rest(watch: SleepWatch) {
    const held = this.paper.state.positions.length + this.live.state.positions.length
    this.awake.set(held > 0)
    const slept = watch.tick(held)
    if (slept) this.say({ agent: 'trader', channel: 'trades', source: 'code', text: sleptText(slept) })
  }
  private awake = new KeepAwake()

  private async loop(ms: number, step: () => Promise<void>) {
    for (;;) {
      try { await step() } catch (e) { console.error(e instanceof Error ? e.message.split('\n')[0] : e) }
      await new Promise(r => setTimeout(r, ms))
    }
  }

  private verified = false
  private async sync() {
    try {
      if (!this.verified) { await this.chain.assertChain(); this.verified = true }
      await this.feed.sync(new Set([...this.paper.held(), ...this.live.held()]))
      this.feed.error = ''
      this.paper.mark(this.feed.launches)
      this.paper.rollDay()
      this.plot(this.curve.paper, this.paper.equity())
      // Exits keep working while paused. Pausing only stops new buys.
      for (const x of this.paper.exits(this.config.limits)) {
        const l = this.feed.launches.get(x.token)
        if (l && Date.now() - l.updatedAt < 30_000) this.close(x.token, x.reason)
      }
    } catch (e) {
      this.feed.error = e instanceof Error ? e.message.split('\n')[0] : 'Connection problem'
      throw e
    } finally { this.changed() }
  }

  /** Real positions are watched on their own loop, so a busy launch feed cannot delay an exit. */
  private async guard() {
    if (!this.wallet.address || !this.verified) return
    try {
      if (this.live.state.pending) await this.live.recover()
      await this.live.mark()
      this.plot(this.curve.live, this.live.equity())
      this.liveError = ''
    } catch (e) { this.liveError = short(e); this.changed(); return }
    this.changed()
    if (!this.live.unlocked) return
    for (const x of this.live.exits(this.config.liveLimits)) {
      try { await this.live.sell(x.token, x.reason, this.config.liveLimits) } catch (e) { console.error('Exit:', short(e)) }
    }
  }
  private liveError = ''

  private report(e: LiveEvent) {
    if (e.type === 'note') this.say({ agent: 'trader', channel: 'trades', source: 'code', token: e.token, text: e.text })
    else {
      const t = e.trade, pnl = t.pnlEth ?? 0, lim = this.config.liveLimits
      this.say({
        agent: 'trader', channel: 'trades', source: 'code', token: { address: t.token, symbol: t.symbol }, hash: t.hash, verdict: e.type === 'buy' ? 'trade' : undefined,
        text: e.type === 'buy' ? `Bought ${Math.round(t.tokens).toLocaleString('en-US')} ${t.symbol} for ${t.eth} real ETH${t.feeEth ? `, including a ${pct(Math.round(t.feeEth / t.eth * 10_000))} Blinks fee` : ''}. Out at +${lim.takeProfitPct}%, -${lim.stopLossPct}% or ${lim.maxHoldMinutes} min.`
          : `Sold ${t.symbol} for ${t.eth.toFixed(5)} real ETH, ${pnl >= 0 ? '+' : ''}${pnl.toFixed(5)} ETH after gas${t.feeEth ? ' and fees' : ''}. ${t.reason}.`,
      })
    }
  }

  async createWallet(passphrase: string) { await this.wallet.create(passphrase); this.changed() }
  async unlockWallet(passphrase: string) { await this.wallet.unlock(passphrase); this.changed() }
  lockWallet() { this.wallet.lock(); this.changed() }

  /** Turning real trading on always needs the passphrase. Turning it off never does. */
  async setLive(on: boolean, passphrase: string) {
    if (on) { await this.wallet.unlock(passphrase); await this.live.mark() }
    this.agents.stop()
    this.live.setEnabled(on)
    this.say({ agent: 'trader', channel: 'trades', source: 'code', text: on ? `Real trading is on. At most ${this.config.liveLimits.maxTradeEth} ETH per trade.${this.live.rate.bps ? ` The Blinks fee is ${pct(this.live.rate.bps)} of each buy and each sell.` : ''}` : 'Real trading is off. New buys are on paper. Real positions you still hold keep following your exit limits.' })
  }

  private close(token: string, reason: string) {
    const t = this.paper.sell(token, reason)
    const pnl = t.pnlEth ?? 0
    this.say({ agent: 'trader', channel: 'trades', token: { address: token, symbol: t.symbol }, source: 'code', text: `Sold ${t.symbol} for ${t.eth.toFixed(4)} pretend ETH, ${pnl >= 0 ? '+' : ''}${pnl.toFixed(4)} ETH. ${reason}.` })
  }

  private async discuss() {
    if (this.paused || this.feed.error || Date.now() - this.feed.lastSync > 60_000) return
    if (this.live.state.enabled && !this.live.unlocked) return
    const next = this.agents.pick(this.feed.list())
    if (next) await this.agents.review(next)
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (paused) this.agents.stop()
    this.changed()
  }

  async sellAll() {
    this.setPaused(true)
    for (const token of this.paper.held()) this.close(token, 'You pressed sell all')
    const stuck: string[] = []
    for (const p of [...this.live.state.positions]) {
      try { await this.live.sell(p.token, 'You pressed sell all', this.config.liveLimits) } catch (e) { stuck.push(`${p.symbol}: ${short(e)}`) }
    }
    if (stuck.length) throw new Error(`Not sold yet. ${stuck.join('. ')}`)
  }

  resetPaper() { this.paper.state = new Paper().state; this.paper.rollDay(); this.curve.paper = []; this.changed() }

  configure(input: unknown) {
    this.config = merge(this.config, input)
    this.store.write('config.json', this.config)
    this.changed()
  }

  forgetKey() { this.config = { ...this.config, apiKey: '' }; this.store.write('config.json', this.config); this.changed() }

  /** Every safety check for a tracked launch, by address or symbol. Copies can share a symbol, so there may be several. */
  check(query: string) {
    const q = query.toLowerCase()
    return this.feed.list().filter(l => l.token.toLowerCase() === q || l.symbol.toLowerCase() === q).slice(0, 10)
      .map(l => ({ token: l.token, name: l.name, symbol: l.symbol, launchedAt: l.launchedAt, updatedAt: l.updatedAt, checks: l.updatedAt ? runChecks(l) : [] }))
  }

  /** What the browser sees. The API key is never included. */
  view() {
    const { apiKey, ...config } = this.effective()
    return {
      config: { ...config, hasKey: !!apiKey }, providers: PROVIDERS,
      ready: this.model.usable(this.effective()), callsLeft: this.model.left(this.config), tokensToday: this.model.tokens,
      ethUsd: this.price.value, paused: this.paused, thinking: this.agents.thinking, notice: this.agents.notice,
      feed: { block: this.feed.block, lastSync: this.feed.lastSync, error: this.feed.error },
      messages: this.messages, minHolders: MIN_HOLDERS,
      live: {
        address: this.wallet.address, unlocked: this.live.unlocked, enabled: this.live.state.enabled, error: this.liveError,
        waiting: this.live.state.pending?.hash ?? '', cash: Number(this.live.balance) / 1e18, equity: this.live.equity(), dayPnl: this.live.dayPnl(),
        positions: this.live.state.positions.map(({ token, symbol, tokens, costEth, valueEth, openedAt }) => ({ token, symbol, tokens, costEth, valueEth, openedAt })),
        trades: this.live.state.trades.slice(-50), curve: this.curve.live,
        fee: { ...this.live.rate, full: this.live.fee.bps, on: !!this.live.fee.wallet, token: this.live.fee.token, held: this.live.blinks, tiers: this.live.fee.tiers },
      },
      launches: this.feed.list().slice(0, 40).map(l => ({
        token: l.token, name: l.name, symbol: l.symbol, launchedAt: l.launchedAt, holders: l.holders, buys: l.buys, sells: l.sells,
        multiple: multiple(l), marketCapEth: marketCapEth(l.tick), checked: l.updatedAt > 0, updatedAt: l.updatedAt,
        creatorShare: l.creatorShare, topHolderShare: l.topHolderShare, topTenShare: l.topTenShare, earlyShare: l.earlyShare, failed: l.updatedAt ? runChecks(l).filter(c => !c.ok).map(c => c.text) : [],
      })),
      paper: {
        equity: this.paper.equity(), cash: this.paper.state.cash, start: START_ETH, dayPnl: this.paper.dayPnl(),
        positions: this.paper.state.positions, trades: this.paper.state.trades.slice(-50), curve: this.curve.paper,
      },
    }
  }
}
