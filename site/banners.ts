/**
 * Draws the 1200x630 share banner of every page into static/banners/, using the page's own headline and colour.
 * Run it after changing a headline or adding a page: node site/banners.ts
 * It needs Google Chrome. Set CHROME to its path if it is not found.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)), out = join(here, 'static/banners')
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const TONE: Record<string, string> = { docs: 'scout', faq: 'analyst', risk: 'risk', terms: 'plain', privacy: 'trader' }

const eyes = '<svg class="eyes" viewBox="0 0 32 14"><ellipse cx="7.5" cy="7" rx="2.7" ry="4.6"/><ellipse cx="24.5" cy="7" rx="2.7" ry="4.6"/></svg>'
const logo = '<div class="logo"><svg viewBox="4 10 24 11"><path d="M6 18.5a4.5 4.5 0 0 1 8 0M18 18.5a4.5 4.5 0 0 1 8 0"/></svg>Blinks</div>'
const crew = `<div class="crew">${['scout', 'analyst', 'risk', 'trader'].map(a => `<b class="${a}">${eyes}</b>`).join('')}</div>`
const css = `
@font-face { font-family: Geist; src: url(${pathToFileURL(join(here, 'static/fonts/geist.woff2'))}); font-weight: 100 900; }
* { box-sizing: border-box; margin: 0; } body { width: 1200px; height: 630px; overflow: hidden; font-family: Geist; color: #18191b; background: #fdfdfd; padding: 56px 64px; position: relative; }
.scout { background: #70a5fa; } .analyst { background: #f6c45f; } .risk { background: #f08571; } .trader { background: #77d18f; } .plain { background: #18191b; color: #f1f1f3; }
.logo { display: flex; align-items: center; gap: 16px; font-size: 36px; font-weight: 620; letter-spacing: -.03em; } .logo svg { width: 60px; } .logo path { fill: none; stroke: currentColor; stroke-width: 2.8; stroke-linecap: round; }
h1 { font-size: 92px; line-height: 1; letter-spacing: -.05em; font-weight: 620; text-wrap: balance; }
.solo h1 { position: absolute; left: 64px; bottom: 60px; width: 690px; } .solo > .eyes { position: absolute; width: 330px; right: 64px; top: 250px; fill: currentColor; }
.all h1 { margin-top: 34px; font-size: 88px; } .crew { position: absolute; left: 64px; right: 64px; bottom: 0; height: 240px; overflow: hidden; display: flex; justify-content: space-between; border-bottom: 6px solid #18191b; align-items: flex-start; }
.crew b { width: 252px; height: 252px; border-radius: 50%; display: grid; place-items: center; box-shadow: inset 0 -16px 32px #0000001c, inset 0 13px 29px #ffffff52; } .crew b .eyes { width: 156px; margin-top: -20px; } .crew b:nth-child(1) { margin-top: 26px; } .crew b:nth-child(2) { margin-top: 46px; } .crew b:nth-child(3) { margin-top: 6px; } .crew b:nth-child(4) { margin-top: 36px; }`

const pages = readdirSync(join(here, 'pages'), { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.html') && f !== '404.html')
const temp = mkdtempSync(join(tmpdir(), 'blinks-banners-'))
const chrome = spawn(CHROME, ['--headless=new', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${temp}/profile`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
try {
  const port = await new Promise<string>((ok, no) => {
    let log = ''
    chrome.on('error', no)
    chrome.stderr.on('data', d => { const m = /ws:\/\/127\.0\.0\.1:(\d+)/.exec(log += d); if (m) ok(m[1]) })
  })
  const tabs = await fetch(`http://127.0.0.1:${port}/json`).then(r => r.json()) as { type: string; webSocketDebuggerUrl: string }[]
  const ws = new WebSocket(tabs.find(t => t.type === 'page')!.webSocketDebuggerUrl)
  await new Promise(r => { ws.onopen = r })
  let id = 0
  const waiting = new Map<number, (v: any) => void>()
  ws.onmessage = e => { const m = JSON.parse(String(e.data)); waiting.get(m.id)?.(m.result); waiting.delete(m.id) }
  const send = (method: string, params = {}) => new Promise<any>(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false })
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  for (const file of pages) {
    const source = readFileSync(join(here, 'pages', file), 'utf8'), path = file.replace(/\.html$/, '')
    const headline = /<h1>(.+?)<\/h1>/.exec(source)?.[1]
    const tone = TONE[path] ?? /class="block (\w+)"/.exec(source)?.[1] ?? 'crew'
    const slug = path === 'index' ? 'home' : path.replace(/\/index$/, '').replace('/', '-')
    writeFileSync(join(temp, 'page.html'), `<!doctype html><meta charset="utf-8"><style>${css}</style><body class="${tone === 'crew' ? 'all' : `solo ${tone}`}">${logo}<h1>${headline}</h1>${tone === 'crew' ? crew : eyes}`)
    await send('Page.navigate', { url: pathToFileURL(join(temp, 'page.html')).href })
    const { result } = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => { while (document.readyState !== 'complete' || !document.querySelector('h1')) await new Promise(r => setTimeout(r, 20)); await document.fonts.load('620 92px Geist'); await document.fonts.ready; const h = document.querySelector('h1'), top = document.querySelector('.logo').getBoundingClientRect().bottom, crew = document.querySelector('.crew'); let size = parseFloat(getComputedStyle(h).fontSize); const fits = () => { const r = h.getBoundingClientRect(); return r.top >= top + 20 && (!crew || r.bottom <= crew.getBoundingClientRect().top + 4) && h.scrollWidth <= h.clientWidth }; while (!fits() && size > 40) h.style.fontSize = --size + 'px'; return size })()` })
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(out, `${slug}.png`), Buffer.from(data, 'base64'))
    console.log(`${slug}.png (headline ${result.value}px)`)
  }
  ws.close()
} finally {
  chrome.kill()
  await new Promise(r => chrome.exitCode !== null || chrome.signalCode ? r(0) : chrome.once('exit', r))
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
