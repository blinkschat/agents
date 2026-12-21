/**
 * The shared Blinks RPC for Robinhood Chain. It forwards only the calls the app needs
 * and keeps the upstream address, which contains a private key, out of every reply.
 */
export interface Env {
  UPSTREAM_RPC_URL?: string
  GATE: { idFromName(name: string): unknown; get(id: unknown): { fetch(url: string): Promise<Response> } }
}

export const LIMIT = 120
const WINDOW = 60_000

/**
 * Counts requests for one IP address. Each address gets its own Durable Object, which handles
 * one request at a time, so the count is exact. Cloudflare's built-in rate limiter is only
 * approximate and let hundreds of requests a minute through in testing.
 */
export class Gate {
  private start = 0
  private count = 0
  async fetch(): Promise<Response> {
    const now = Date.now()
    if (now - this.start >= WINDOW) { this.start = now; this.count = 0 }
    if (++this.count <= LIMIT) return new Response('ok')
    return new Response(String(Math.max(1, Math.ceil((this.start + WINDOW - now) / 1000))), { status: 429 })
  }
}

interface Call { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }

const METHODS = new Set([
  'eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_call', 'eth_getLogs', 'eth_getBalance', 'eth_getCode',
  'eth_getTransactionCount', 'eth_getTransactionReceipt', 'eth_getTransactionByHash', 'eth_estimateGas',
  'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory', 'eth_sendRawTransaction',
])
const MAX_BODY = 100_000
const MAX_BATCH = 20
const MAX_LOG_RANGE = 5_000_000

const json = (status: number, value: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } })
const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: typeof id === 'string' || typeof id === 'number' ? id : null, error: { code, message } })

/** Returns why a call is refused, or an empty string. */
export function refuse(c: Call): string {
  if (!c || typeof c !== 'object' || typeof c.method !== 'string') return 'Invalid request'
  if (!METHODS.has(c.method)) return 'Method not supported by the Blinks RPC'
  if (c.params !== undefined && !Array.isArray(c.params)) return 'Invalid params'
  if (c.method === 'eth_getLogs') {
    const f = (c.params as Record<string, unknown>[] | undefined)?.[0]
    if (!f || typeof f !== 'object' || !f.address || (Array.isArray(f.address) && (!f.address.length || f.address.length > 100))) return 'Logs need a contract address'
    if (f.blockHash === undefined) {
      const from = Number(f.fromBlock), to = Number(f.toBlock)
      if (!Number.isFinite(from) || !Number.isFinite(to) || to - from > MAX_LOG_RANGE) return 'Logs need a block range of 5,000,000 or less'
    }
  }
  return ''
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'GET') return json(200, { name: 'Blinks RPC', chainId: 4663, use: 'POST JSON-RPC requests to this address' })
    if (req.method !== 'POST') return json(405, fail(null, -32600, 'Use POST'))
    if (!env.UPSTREAM_RPC_URL) return json(503, fail(null, -32000, 'The Blinks RPC is not set up yet'))

    let gate: Response
    try { gate = await env.GATE.get(env.GATE.idFromName(req.headers.get('cf-connecting-ip') ?? 'unknown')).fetch('https://gate/') }
    catch { return json(503, fail(null, -32000, 'The Blinks RPC is busy. Try again shortly'), { 'retry-after': '5' }) }
    if (gate.status === 429) return json(429, fail(null, -32005, 'Too many requests. Wait a minute or use your own RPC'), { 'retry-after': await gate.text() })

    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json(413, fail(null, -32600, 'Request too large'))
    const text = await req.text()
    if (text.length > MAX_BODY) return json(413, fail(null, -32600, 'Request too large'))
    let input: unknown
    try { input = JSON.parse(text) } catch { return json(400, fail(null, -32700, 'Invalid JSON')) }

    const calls = (Array.isArray(input) ? input : [input]) as Call[]
    if (!calls.length || calls.length > MAX_BATCH) return json(400, fail(null, -32600, `Send 1 to ${MAX_BATCH} calls at a time`))
    for (const c of calls) {
      const why = refuse(c)
      if (why) return json(400, fail(c?.id, -32601, why))
    }

    try {
      const res = await fetch(env.UPSTREAM_RPC_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000), redirect: 'manual',
        body: JSON.stringify(calls.length === 1 && !Array.isArray(input) ? pick(calls[0]) : calls.map(pick)),
      })
      if (!res.ok) console.error(`Upstream status ${res.status}`)
      // Workers cannot refuse redirects outright, so a redirect is treated as a failure here.
      if (res.status >= 300 && res.status < 400) return json(502, fail(null, -32000, 'Upstream error'))
      if (res.status === 429) return json(429, fail(null, -32005, 'The Blinks RPC is busy. Try again shortly'), { 'retry-after': '5' })
      const reply = await res.text()
      const secret = new URL(env.UPSTREAM_RPC_URL)
      const key = secret.pathname.split('/').pop() ?? ''
      if (reply.includes(secret.host) || (key.length > 8 && reply.includes(key))) { console.error('Upstream reply named the upstream'); return json(502, fail(null, -32000, 'Upstream error')) }
      JSON.parse(reply)
      return new Response(reply, { status: res.ok ? 200 : 502, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
    } catch (e) {
      // Only the error type, never the message, which could include the upstream address.
      console.error(`Upstream failed: ${e instanceof Error ? e.name : typeof e}`)
      return json(502, fail(null, -32000, 'Upstream error'))
    }
  },
}

const pick = (c: Call) => ({ jsonrpc: '2.0', id: c.id ?? null, method: c.method, params: c.params ?? [] })
