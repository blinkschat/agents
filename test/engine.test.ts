import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Agents, ruleOpinion } from '../src/agents.ts'
import { POOL_MANAGER } from '../src/chain.ts'
import { runChecks } from '../src/checks.ts'
import { defaults, merge } from '../src/config.ts'
import { quoteBuy, quoteSell } from '../src/curve.ts'
import { clean } from '../src/feed.ts'
import { Ledger } from '../src/ledger.ts'
import { Model, parseOpinion } from '../src/llm.ts'
import { Paper } from '../src/paper.ts'
import { allowed } from '../src/server.ts'
import type { Launch, Message } from '../src/types.ts'

const A = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`
const launch = (over: Partial<Launch> = {}): Launch => ({
  token: A(1001), deployer: A(1002), hook: A(1003), poolId: '0x01', name: 'Test', symbol: 'TEST', block: 1, launchedAt: Date.now() - 10 * 60_000,
  openTick: 202000, tick: 192000, liquidity: 4.11e22, hookFeeBps: 100, creatorTaxBps: 0, deployerLaunches: 1, buys: 80, sells: 30, holders: 60,
  creatorShare: 0.02, topHolderShare: 0.03, topTenShare: 0.18, earlyShare: 0.05, updatedAt: Date.now(), ...over,
})

test('price math matches the Pons v3 docs table', () => {
  const open = { tick: 202000, openTick: 202000, liquidity: 4.11e22, feeBps: 0 }
  assert.ok(Math.abs(quoteBuy(open, 0.7).out / 292.9e6 - 1) < 0.005)
  assert.ok(Math.abs(quoteBuy(open, 3.653).out / 683.8e6 - 1) < 0.005)
})

test('a round trip loses fees and never creates money', () => {
  const pool = { tick: 195000, openTick: 202000, liquidity: 4.11e22, feeBps: 100 }
  const back = quoteSell(pool, quoteBuy(pool, 0.02).out).out
  assert.ok(back < 0.02 && back > 0.018)
})

test('nothing can be sold below the opening price', () => {
  assert.equal(quoteSell({ tick: 202000, openTick: 202000, liquidity: 4.11e22, feeBps: 100 }, 1e6).out, 0)
})

test('ledger rebuilds holders and ignores the launch transfer', () => {
  const hook = A(9), creator = A(5), pm = POOL_MANAGER as `0x${string}`, unit = 10n ** 18n
  const led = new Ledger(creator, hook, 100n)
  led.apply([
    { from: hook, to: pm, value: 10n ** 27n, block: 100n },
    { from: pm, to: creator, value: 50_000_000n * unit, block: 100n },
    { from: pm, to: A(6), value: 100_000_000n * unit, block: 110n },
    { from: pm, to: A(7), value: 10_000_000n * unit, block: 900n },
    { from: A(7), to: pm, value: 10_000_000n * unit, block: 950n },
  ])
  const s = led.stats()
  assert.deepEqual([s.buys, s.sells, s.holders], [3, 1, 2])
  assert.ok(Math.abs(s.creatorShare - 0.05) < 1e-6 && Math.abs(s.topHolderShare - 0.1) < 1e-6 && Math.abs(s.earlyShare - 0.1) < 1e-6)
})

test('each hard check can veto', () => {
  assert.ok(runChecks(launch()).every(c => c.ok))
  for (const bad of [{ creatorTaxBps: 500 }, { creatorShare: 0.2 }, { topHolderShare: 0.2 }, { topTenShare: 0.5 }, { earlyShare: 0.4 }, { sells: 0 }, { deployerLaunches: 9 }])
    assert.equal(runChecks(launch(bad)).filter(c => !c.ok).length, 1, JSON.stringify(bad))
})

test('limits block duplicates, too many positions, high impact and the daily loss', () => {
  const lim = defaults().limits
  const p = new Paper()
  p.buy(launch(), lim, 'x')
  assert.match(p.blocked(launch(), lim), /Already holding/)
  p.buy(launch({ token: A(2) }), lim, 'x'); p.buy(launch({ token: A(3) }), lim, 'x')
  assert.match(p.blocked(launch({ token: A(4) }), lim), /open positions/)
  assert.match(new Paper().blocked(launch({ liquidity: 1e20 }), lim), /impact/)
  const loser = new Paper(); loser.rollDay(); loser.state.cash = 0.9
  assert.match(loser.blocked(launch(), lim), /Daily loss/)
})

test('take profit, stop loss and time exits fire', () => {
  const lim = defaults().limits
  for (const [change, want] of [[{ valueEth: 0.04 }, /Take profit/], [{ valueEth: 0.01 }, /Stop loss/], [{ openedAt: 0 }, /Held for/]] as const) {
    const p = new Paper(); p.buy(launch(), lim, 'x'); Object.assign(p.state.positions[0], change)
    assert.match(p.exits(lim)[0].reason, want)
  }
})

test('model replies are parsed strictly', () => {
  const o = parseOpinion('<think>{"no":1}</think>```json\n{"message":"Looks thin \u2014 pass","verdict":"pass","confidence":400}\n```')
  assert.deepEqual(o, { message: 'Looks thin, pass', verdict: 'pass', confidence: 100 })
  for (const bad of ['buy it', '{"message":"x","verdict":"BUY","confidence":99}', '{"verdict":"trade","confidence":99}']) assert.throws(() => parseOpinion(bad))
})

test('switching provider drops the old key, and limits are clamped', () => {
  const a = merge(defaults(), { provider: 'openrouter', apiKey: 'test-value' })
  assert.equal(a.apiKey, 'test-value')
  const b = merge(a, { provider: 'phala', limits: { maxTradeEth: 99, stopLossPct: 'x' }, baseUrl: 'https://evil.example' })
  assert.equal(b.apiKey, ''); assert.equal(b.baseUrl, 'https://inference.phala.com/v1')
  assert.equal(b.limits.maxTradeEth, 0.5); assert.equal(b.limits.stopLossPct, 25)
})

test('only the local page can reach the server', () => {
  const ok = { host: 'localhost:4663', origin: 'http://localhost:4663', 'content-type': 'application/json' }
  assert.ok(allowed({ method: 'POST', headers: ok }, 4663))
  assert.ok(!allowed({ method: 'POST', headers: { ...ok, origin: 'https://evil.example' } }, 4663))
  assert.ok(!allowed({ method: 'POST', headers: { ...ok, origin: undefined } }, 4663))
  assert.ok(!allowed({ method: 'GET', headers: { host: 'evil.example' } }, 4663))
})

test('token names are stripped of markup', () => assert.equal(clean('<b>Hi</b>\n{x}', 20), 'bHi/bx'))

function desk(ask: (system: string) => Promise<unknown>) {
  const said: Omit<Message, 'id' | 'at'>[] = []
  const config = { ...defaults(), provider: 'local' as const, model: 'm', baseUrl: 'http://x' }
  const model = new Model(); let calls = 0
  model.ask = (async (_c: unknown, s: string) => { calls++; return ask(s) }) as never
  const paper = new Paper()
  return { said, paper, calls: () => calls, agents: new Agents({ config: () => config, model, account: () => paper, live: () => false, say: m => said.push(m), changed() {}, paused: () => false }) }
}

test('agents buy only when Analyst and Risk both agree', async () => {
  const yes = desk(async () => ({ message: 'ok', verdict: 'trade', confidence: 80 }))
  await yes.agents.review(launch())
  assert.equal(yes.paper.state.positions.length, 1)
  const no = desk(async s => ({ message: 'ok', verdict: s.includes('You are Risk') ? 'pass' : 'trade', confidence: 80 }))
  await no.agents.review(launch())
  assert.equal(no.paper.state.positions.length, 0)
})

test('a code veto spends no model calls, and a broken model never buys', async () => {
  const veto = desk(async () => ({ message: 'ok', verdict: 'trade', confidence: 99 }))
  await veto.agents.review(launch({ creatorShare: 0.5 }))
  assert.equal(veto.calls(), 0); assert.equal(veto.paper.state.positions.length, 0)
  assert.equal(veto.said.at(-1)?.verdict, 'veto')
  const broken = desk(async () => { throw new Error('HTTP 500') })
  await broken.agents.review(launch())
  assert.equal(broken.paper.state.positions.length, 0)
})

test('rules mode has opinions without a model', () => {
  assert.equal(ruleOpinion('analyst', launch({ holders: 12 })).verdict, 'pass')
  assert.equal(ruleOpinion('risk', launch()).verdict, 'trade')
})
