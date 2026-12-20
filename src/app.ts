import { Agents, MIN_HOLDERS } from './agents.ts'
import { Chain } from './chain.ts'
import { runChecks } from './checks.ts'
import { merge, defaults, PROVIDERS } from './config.ts'
import { marketCapEth, multiple } from './curve.ts'
import { Feed } from './feed.ts'
import { Model } from './llm.ts'
import { Paper, START_ETH, type PaperState } from './paper.ts'
import type { Store } from './store.ts'
import type { Config, Message } from './types.ts'

interface Saved { messages: Message[]; paper: PaperState; paused: boolean }

const ENV_KEY: Record<string, string | undefined> = { openrouter: process.env.OPENROUTER_API_KEY, phala: process.env.PHALA_AI_API_KEY }

export class App {
  config: Config
  messages: Message[]
  paused: boolean
  paper: Paper
  model = new Model()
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
    this.nextId = (this.messages.at(-1)?.id ?? 0) + 1
    this.feed = new Feed(chain)
    this.agents = new Agents({
      config: () => this.effective(), model: this.model, paper: this.paper,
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

  save() { this.store.write('state.json', { messages: this.messages, paper: this.paper.state, paused: this.paused } satisfies Saved) }

  say(m: Omit<Message, 'id' | 'at'>) {
    this.messages.push({ ...m, id: this.nextId++, at: Date.now() })
    if (this.messages.length > 400) this.messages.splice(0, this.messages.length - 400)
    this.changed()
  }

  async run() {
    this.paper.rollDay()
    void this.loop(6_000, () => this.sync())
    void this.loop(3_000, () => this.discuss())
  }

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
      await this.feed.sync(this.paper.held())
      this.feed.error = ''
      this.paper.mark(this.feed.launches)
      this.paper.rollDay()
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

  private close(token: string, reason: string) {
    const t = this.paper.sell(token, reason)
    const pnl = t.pnlEth ?? 0
    this.say({ agent: 'trader', channel: 'trades', token: { address: token, symbol: t.symbol }, source: 'code', text: `Paper sold ${t.symbol} for ${t.eth.toFixed(4)} ETH, ${pnl >= 0 ? '+' : ''}${pnl.toFixed(4)} ETH. ${reason}.` })
  }

  private async discuss() {
    if (this.paused || this.feed.error || Date.now() - this.feed.lastSync > 60_000) return
    const next = this.agents.pick(this.feed.list())
    if (next) await this.agents.review(next)
  }

  setPaused(paused: boolean) {
    this.paused = paused
    if (paused) this.agents.stop()
    this.changed()
  }

  sellAll() {
    this.setPaused(true)
    for (const token of this.paper.held()) this.close(token, 'You pressed sell all')
  }

  resetPaper() { this.paper.state = new Paper().state; this.paper.rollDay(); this.changed() }

  configure(input: unknown) {
    this.config = merge(this.config, input)
    this.store.write('config.json', this.config)
    this.changed()
  }

  forgetKey() { this.config = { ...this.config, apiKey: '' }; this.store.write('config.json', this.config); this.changed() }

  /** What the browser sees. The API key is never included. */
  view() {
    const { apiKey, ...config } = this.effective()
    return {
      config: { ...config, hasKey: !!apiKey }, providers: PROVIDERS,
      ready: this.model.usable(this.effective()), callsLeft: this.model.left(this.config), tokensToday: this.model.tokens,
      paused: this.paused, thinking: this.agents.thinking, notice: this.agents.notice,
      feed: { block: this.feed.block, lastSync: this.feed.lastSync, error: this.feed.error },
      messages: this.messages, minHolders: MIN_HOLDERS,
      launches: this.feed.list().slice(0, 40).map(l => ({
        token: l.token, name: l.name, symbol: l.symbol, launchedAt: l.launchedAt, holders: l.holders, buys: l.buys, sells: l.sells,
        multiple: multiple(l), marketCapEth: marketCapEth(l.tick), failed: l.updatedAt ? runChecks(l).filter(c => !c.ok).map(c => c.text) : [],
      })),
      paper: {
        equity: this.paper.equity(), cash: this.paper.state.cash, start: START_ETH, dayPnl: this.paper.dayPnl(),
        positions: this.paper.state.positions, trades: this.paper.state.trades.slice(-50),
      },
    }
  }
}
