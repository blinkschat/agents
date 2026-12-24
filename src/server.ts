import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { App } from './app.ts'
import { short } from './live.ts'
import { Store } from './store.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const FILES: Record<string, [string, string]> = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
}

/** Only this computer may talk to the app, and only from its own page. */
export function allowed(req: Pick<IncomingMessage, 'headers' | 'method'>, port: number): boolean {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
  if (!hosts.includes(req.headers.host ?? '')) return false
  if (req.method === 'GET') return true
  return hosts.some(h => req.headers.origin === `http://${h}`) && req.headers['content-type'] === 'application/json'
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = ''
  for await (const chunk of req) { text += chunk; if (text.length > 20_000) throw new Error('Request too large') }
  return JSON.parse(text || '{}')
}

export function serve(app: App, port: number) {
  const json = (res: ServerResponse, code: number, value: unknown) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)) }
  const server = createServer(async (req, res) => {
    try {
      const { port: live } = server.address() as { port: number }
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('referrer-policy', 'no-referrer')
      res.setHeader('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
      if (!allowed(req, live)) return json(res, 403, { error: 'Forbidden' })
      const path = (req.url ?? '/').split('?')[0]
      if (req.method === 'GET') {
        if (path === '/api/state') return json(res, 200, app.view())
        if (path === '/api/check') return json(res, 200, { found: app.check(new URL(req.url!, 'http://localhost').searchParams.get('token') ?? '') })
        if (path === '/api/events') {
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
          const send = () => { res.write(`data: ${JSON.stringify(app.view())}\n\n`) }
          send()
          const off = app.onChange(send)
          req.on('close', off)
          return
        }
        const file = Object.hasOwn(FILES, path) ? FILES[path] : undefined
        if (!file) return json(res, 404, { error: 'Not found' })
        res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-cache' })
        return res.end(await readFile(`${root}${file[0]}`))
      }
      if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' })
      const input = await body(req)
      const { passphrase = '', on = false } = input as { passphrase?: string; on?: boolean }
      if (typeof passphrase !== 'string' || passphrase.length > 500) return json(res, 400, { error: 'Invalid passphrase' })
      if (path === '/api/pause') app.setPaused((input as { paused?: unknown }).paused !== false)
      else if (path === '/api/sell-all') await app.sellAll()
      else if (path === '/api/reset') app.resetPaper()
      else if (path === '/api/config') app.configure(input)
      else if (path === '/api/forget-key') app.forgetKey()
      else if (path === '/api/wallet/create') await app.createWallet(passphrase)
      else if (path === '/api/wallet/unlock') await app.unlockWallet(passphrase)
      else if (path === '/api/wallet/lock') app.lockWallet()
      else if (path === '/api/wallet/reveal') return json(res, 200, { key: await app.wallet.reveal(passphrase) })
      else if (path === '/api/live') await app.setLive(on === true, passphrase)
      else return json(res, 404, { error: 'Not found' })
      json(res, 200, { ok: true })
    } catch (e) {
      if (!res.headersSent) json(res, 400, { error: e instanceof SyntaxError ? 'Invalid JSON' : short(e) })
      else res.end()
    }
  })
  server.listen(port, '127.0.0.1')
  return server
}

if (import.meta.main) {
  const port = Number(process.env.PORT) || 4663
  const app = new App(new Store(process.env.BLINKS_DATA_DIR || `${root}data`))
  const server = serve(app, port)
  server.on('listening', () => { console.log(`\n  Blinks is awake: http://localhost:${port}\n  ${app.live.state.enabled ? 'Real trading is on. Unlock the wallet in the app to continue.' : 'Paper trading.'} Press Ctrl+C to stop.\n`); void app.run() })
  server.on('error', e => { console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${port} is busy. Try PORT=4700 npm start` : e); process.exit(1) })
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { app.save(); process.exit(0) })
}
