import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { after, test } from 'node:test'
import { App } from '../src/app.ts'
import { answer, local, type Api } from '../src/mcp.ts'
import { serve } from '../src/server.ts'
import { Store } from '../src/store.ts'
import type { Launch } from '../src/types.ts'

const A = (n: number) => `0x${n.toString(16).padStart(40, 'a')}` as `0x${string}`
const launch = (over: Partial<Launch> = {}): Launch => ({
  token: A(1), deployer: A(2), hook: A(3), poolId: '0x01', name: 'Test', symbol: 'TEST', block: 1, launchedAt: Date.now() - 10 * 60_000,
  openTick: 202000, tick: 192000, liquidity: 4.11e22, hookFeeBps: 100, creatorTaxBps: 0, deployerLaunches: 1, buys: 80, sells: 30, holders: 60,
  creatorShare: 0.02, topHolderShare: 0.03, topTenShare: 0.18, earlyShare: 0.05, updatedAt: Date.now(), ...over,
})

const dir = mkdtempSync(join(tmpdir(), 'blinks-mcp-'))
const app = new App(new Store(dir)), server = serve(app, 0)
await once(server, 'listening')
const api = local((server.address() as AddressInfo).port)
after(() => { server.close(); server.closeAllConnections(); app.save(); setTimeout(() => rmSync(dir, { recursive: true, force: true }), 200) })
for (const l of [launch(), launch({ token: A(4), symbol: 'BAD', creatorTaxBps: 900, sells: 0 }), launch({ token: A(5), symbol: 'TWIN' }), launch({ token: A(6), symbol: 'TWIN' }), launch({ token: A(7), symbol: 'NEW', updatedAt: 0 })]) app.feed.launches.set(l.token, l)

const rpc = (method: string, params?: object, via: Api = api) => answer({ jsonrpc: '2.0', id: 1, method, params }, via)
async function use(name: string, args: object = {}, via?: Api) {
  const { result } = (await rpc('tools/call', { name, arguments: args }, via))!
  return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text)
}

test('the MCP handshake answers requests and stays quiet for notifications', async () => {
  const hi = (await rpc('initialize', { protocolVersion: '2025-06-18' }))!.result
  assert.equal(hi.protocolVersion, '2025-06-18')
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' }))!.result.protocolVersion, '2025-11-25')
  assert.equal(await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, api), undefined)
  assert.equal((await rpc('nope'))!.error.code, -32601)
  assert.equal((await rpc('tools/call', { name: 'buy' }))!.error.code, -32602)
})

test('outside AI apps can look and pause, and nothing else', async () => {
  const { tools } = (await rpc('tools/list'))!.result
  assert.deepEqual(tools.filter((t: any) => !t.annotations.readOnlyHint).map((t: any) => t.name), ['pause_buying'])
  const asked: string[] = []
  const spy: Api = (path, body) => { asked.push(`${body ? 'POST' : 'GET'} ${path.split('?')[0]} ${body ? JSON.stringify(body) : ''}`.trim()); return api(path, body) }
  for (const t of tools) await use(t.name, t.name === 'check_token' ? { token: 'TEST' } : { paused: false, on: true }, spy)
  assert.deepEqual([...new Set(asked)].sort(), ['GET /api/check', 'GET /api/state', 'POST /api/pause {"paused":true}'])
  assert.equal(app.paused, true)
})

test('a token can be checked by address or symbol, and copies are not guessed', async () => {
  const good = await use('check_token', { token: A(1).toUpperCase().replace('0X', '0x') })
  assert.equal(good.result, 'passed all 7 checks')
  assert.equal((await use('check_token', { token: '$bad' })).result, 'failed 2 of 7 checks')
  assert.equal((await use('check_token', { token: 'twin' })).tokens.length, 2)
  assert.equal((await use('check_token', { token: 'NEW' })).result, 'not checked yet')
  assert.equal((await use('check_token', { token: A(99) })).result, 'unknown')
  assert.match((await use('check_token')).error, /address or a symbol/)
})

test('the debate can be filtered, and limits are checked', async () => {
  for (let i = 0; i < 3; i++) app.say({ agent: 'risk', channel: 'risk', source: 'code', verdict: 'veto', text: `Veto ${i}`, token: { address: A(4), symbol: 'BAD' } })
  app.say({ agent: 'scout', channel: 'trenches', source: 'code', text: 'Other', token: { address: A(1), symbol: 'TEST' } })
  assert.deepEqual((await use('read_debate', { token: 'bad', limit: 2 })).messages.map((m: any) => m.text), ['Veto 1', 'Veto 2'])
  assert.equal((await use('latest_launches', { limit: 2 })).launches.length, 2)
  for (const limit of [0, 1.5, 101, '5']) assert.match((await use('read_debate', { limit })).error, /whole number/)
})

test('keys, passphrases and the wallet address never reach the other AI', async () => {
  await app.createWallet('correct horse battery')
  app.configure({ provider: 'openrouter', apiKey: 'sk-secret-key' })
  app.paper.buy(launch(), app.config.limits, 'Approved by Analyst and Risk')
  let all = ''
  for (const [name, args] of [['latest_launches', {}], ['check_token', { token: 'TEST' }], ['read_debate', {}], ['portfolio', {}]] as const) all += JSON.stringify(await use(name, args))
  assert.ok(all.includes('practice_money') && all.includes('Approved by Analyst and Risk'))
  assert.ok(!all.includes('sk-secret-key') && !all.toLowerCase().includes(app.wallet.address.toLowerCase()))
})

test('a stopped app gives a clear message instead of a crash', async () => {
  assert.match((await use('portfolio', {}, local(1))).error, /not running on port 1/)
})
