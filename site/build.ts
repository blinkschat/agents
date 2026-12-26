/**
 * Builds the website: wraps every page in pages/ with the shared head, menu and footer, and copies static/.
 * A page starts with a comment holding its title and description. Pages may use these tags:
 *   [[fee]]  [[most]]  [[tiers]]  [[feedata]]  [[ca]]  [[contract]]  all from src/fee.ts, so the site and the app agree
 *   [[results]]  [[hours]]  the public test, from results.json
 *   [[eyes]]  [[face scout]]  [[shot trades 1376 1038 | alt text]]  [[next checks]]  [[code | commands]]
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FEE, rate } from '../src/fee.ts'
import { headline, HOURS, type Results, type Side } from './results.ts'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, 'dist'), pages = join(here, 'pages')
const SITE = 'https://blinks.chat', REPO = 'https://github.com/blinkschat/agents', X = 'https://x.com/blinkschat'

const FEATURES = [
  { id: 'agents', tone: 'crew', name: 'The four agents', text: 'Who does what, and whose vote counts' },
  { id: 'checks', tone: 'risk', name: 'Safety checks', text: 'Seven tests that no model can overrule' },
  { id: 'limits', tone: 'trader', name: 'Trading limits', text: 'Size, losses and exits, held in code' },
  { id: 'paper-trading', tone: 'analyst', name: 'Pretend money', text: 'Live prices, nothing at stake' },
  { id: 'real-trading', tone: 'plain', name: 'Real trading', text: 'A separate wallet that you hold' },
  { id: 'models', tone: 'scout', name: 'Models and privacy', text: 'Public, private, local or none' },
  { id: 'mcp', tone: 'analyst', name: 'MCP tools', text: 'Ask about your agents from other AI apps' },
]

const eyes = '<svg class="eyes" viewBox="0 0 32 14" aria-hidden="true"><path d="M3 10a5 5 0 0 1 9 0M20 10a5 5 0 0 1 9 0"/><g><ellipse cx="7.5" cy="7" rx="2.7" ry="4.6"/><ellipse cx="24.5" cy="7" rx="2.7" ry="4.6"/></g></svg>'
const face = (who: string) => `<span class="face ${who}">${eyes}</span>`
const logo = '<svg class="logo" viewBox="4 10 24 11" aria-hidden="true"><path d="M6 18.5a4.5 4.5 0 0 1 8 0M18 18.5a4.5 4.5 0 0 1 8 0"/></svg>'
// Brand icons from Simple Icons (CC0).
const icon = (d: string) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`
const social = `<a class="round" href="${REPO}" aria-label="Blinks on GitHub" title="GitHub">${icon('M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12')}</a><a class="round" href="${X}" aria-label="Blinks on X" title="X">${icon('M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z')}</a>`
const swatch = (tone: string) => tone === 'crew' ? '<i class="swatch crew"><i></i><i></i><i></i><i></i></i>' : `<i class="swatch ${tone}">${eyes}</i>`
const links = FEATURES.map(f => `<a href="/features/${f.id}">${swatch(f.tone)}<span><b>${f.name}</b><small>${f.text}</small></span></a>`).join('')
const NAV = [['/how-it-works', 'How it works'], ['/docs', 'Docs'], ['/security', 'Security'], ['/faq', 'FAQ'], ['/token', '$BLINKS']]

const header = (path: string) => {
  const nav = NAV.map(([href, name]) => `<a href="${href}"${path === href ? ' aria-current="page"' : ''}>${name}</a>`).join('')
  return `<a class="skip" href="#main">Skip to content</a>
<header class="bar"><a class="brand" href="/">${logo}Blinks</a>
<nav aria-label="Main"><details class="drop"><summary${path.startsWith('/features') ? ' class="here"' : ''}>Features</summary><div class="menu">${links}<a class="all" href="/features/">See all features</a></div></details>${nav}</nav>
<div class="act"><span class="social">${social}</span><a class="button solid" href="/docs">Get started</a></div>
<details class="burger"><summary aria-label="Menu"><i></i><i></i></summary><div class="sheet">${links}<div class="more">${nav}</div><div class="social">${social}</div></div></details></header>`
}

const column = (title: string, items: string[][]) => `<div><h2>${title}</h2><ul>${items.map(([href, name]) => `<li><a href="${href}">${name}</a></li>`).join('')}</ul></div>`
const footer = `<footer><div class="foot">
<div class="sign"><a class="brand" href="/">${logo}Blinks</a><p>Personal AI trading agents for Robinhood Chain. Open source. Runs on your own computer.</p><div class="social">${social}</div></div>
<nav aria-label="Footer">
${column('Features', FEATURES.map(f => [`/features/${f.id}`, f.name]))}
${column('Learn', [['/how-it-works', 'How it works'], ['/docs', 'Docs'], ['/docs#troubleshooting', 'Troubleshooting'], ['/results', 'AI vs rules test'], ['/faq', 'FAQ']])}
${column('Project', [['/token', '$BLINKS'], [REPO, 'Source code'], [`${REPO}/issues`, 'Report a problem'], [`${REPO}/commits/main`, 'Latest changes'], [`${REPO}/blob/main/LICENSE`, 'MIT license']])}
${column('Trust', [['/security', 'Security'], ['/risk', 'Risk notice'], ['/privacy', 'Privacy'], ['/terms', 'Terms']])}
</nav></div>
<div class="peek" aria-hidden="true">${['scout', 'analyst', 'risk', 'trader'].map(face).join('')}</div>
<p class="fine">New tokens are extremely risky and most lose nearly all of their value. Blinks is experimental software and not financial advice. It is independent and not affiliated with Robinhood or Pons.</p></footer>`

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

// The website always describes the fee as charged, even before a fee wallet is set in the app.
const charged = { ...FEE, wallet: '0x0', token: '0x0' } as const
const pay = (held: number) => `${rate(charged, held).bps / 100}%`
const short = (n: number) => n >= 1e6 ? `${n / 1e6} million` : n.toLocaleString('en-US')
const tiers = `<ul class="tiers">${[{ hold: 0, off: 0 }, ...FEE.tiers].map((t, i) => `<li class="${['idle', 'scout', 'analyst', 'trader'][i]}">${eyes}<div><span class="big">${pay(t.hold)}</span><b>${t.off ? `${t.off}% off` : 'Full fee'}</b><small>${t.off ? `${short(t.hold)} $BLINKS` : 'Without $BLINKS'}</small></div></li>`).join('')}</ul>`
// The contract address box. It says TBA until FEE.token is set, then shows that address everywhere.
const ca = `<div class="ca"><b>CA</b><code>${FEE.token || 'TBA'}</code><button type="button" class="copy"${FEE.token ? '' : ' disabled'} aria-label="Copy the $BLINKS contract address">Copy</button></div>`
const contract = `${ca}<p class="note">${FEE.token ? '$BLINKS on Robinhood Chain.' : `The address will appear here and on <a href="${X}">@blinkschat</a>. Until then, treat any token using this name as fake.`}</p>`

// The public test. Set RESULTS to another file to preview it.
const test = JSON.parse(readFileSync(process.env.RESULTS ?? join(here, 'results.json'), 'utf8')) as Results
const day = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const clock = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC on ${day(at)}`
const signed = (n: number, digits: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n).toFixed(digits)}`
function outcome(t: Results): string {
  const sides = [['analyst', 'Simple rules', 'No AI', t.rules], ['scout', 'AI', t.model ?? 'A language model', t.ai]] as const
  const card = (big: (s: Side) => string, small: (s: Side) => string) => `<ul class="duel">${sides.map(([tone, name, kind, s]) => `<li class="${tone}">${eyes}<div><span class="big">${s ? big(s) : 'Ready'}</span><b>${name}</b>${s ? `<small>${small(s)}</small>` : ''}<small>${html(kind)}</small></div></li>`).join('')}</ul>`
  if (t.status === 'waiting') return `<section><h2>Starting soon.</h2><p class="lead">Both copies are set up and have made no trades yet.</p>${card(() => '', () => '')}</section>`
  if (t.status === 'running') return `<section><h2>The test is running.</h2><p class="lead">It started at ${clock(t.started!)} and runs for ${HOURS} hours. The result will be here after it ends.</p>${card(() => 'Trading', () => '')}</section>`
  const r = t.rules!, a = t.ai!
  const span = (m: number) => `${Math.floor(m / 60)} hours ${m % 60} minutes`
  const ran = t.minutes ? `It was meant to run for ${HOURS} hours from ${clock(t.started!)}. Our computer went to sleep during it, so both copies ran for about ${span(t.minutes)}.` : `It ran for ${HOURS} hours from ${clock(t.started!)}.`
  const list = [...r.trades.map(x => ({ ...x, by: 'Rules' })), ...a.trades.map(x => ({ ...x, by: 'AI' }))].sort((x, y) => x.at - y.at)
  return `<section><h2>${headline(r, a)}</h2><p class="lead">${ran} Totals are after fees and include tokens still held.</p>${card(s => `${signed(s.total * 100, 1)}%`, s => `${signed(s.total, 4)} pretend ETH. ${s.wins} wins in ${s.finished} finished trade${s.finished === 1 ? '' : 's'}, ${s.open} still open.`)}</section>
<section><h2>Every finished trade.</h2>${list.length ? `<div class="scroll trades" tabindex="0"><table><thead><tr><th scope="col">Token</th><th scope="col">Copy</th><th scope="col">Result</th><th scope="col">Why it sold</th></tr></thead><tbody>${list.map(x => `<tr><th scope="row">${html(x.symbol)}</th><td>${x.by}</td><td>${signed(x.pnl, 4)} ETH</td><td>${html(x.reason)}</td></tr>`).join('')}</tbody></table></div>${t.note ? `<p class="lead">${html(t.note)}</p>` : ''}` : '<p class="lead">Neither copy finished a trade.</p>'}</section>`
}

function tags(body: string): string {
  return body
    .replaceAll('[[fee]]', () => pay(0)).replaceAll('[[most]]', () => `${FEE.tiers.at(-1)!.off}%`)
    .replaceAll('[[tiers]]', () => tiers).replaceAll('[[contract]]', () => contract).replaceAll('[[ca]]', () => ca).replaceAll('[[feedata]]', () => html(JSON.stringify({ bps: FEE.bps, tiers: FEE.tiers })))
    .replaceAll('[[results]]', () => outcome(test)).replaceAll('[[hours]]', String(HOURS))
    .replaceAll('[[eyes]]', eyes)
    .replace(/\[\[face ([\w ]+)\]\]/g, (_, who) => face(who))
    .replace(/\[\[shot ([\w-]+) (\d+) (\d+) \| ([^\]]+)\]\]/g, (_, name, w, h, alt) =>
      `<picture><source srcset="/img/${name}-dark.webp" media="(prefers-color-scheme: dark)"><img src="/img/${name}-light.webp" width="${w}" height="${h}" alt="${html(alt)}"${name === 'app' ? '' : ' loading="lazy"'}></picture>`)
    .replace(/\[\[code \|\s([\s\S]+?)\]\]/g, (_, code) => `<div class="code"><pre tabindex="0"><code>${html(code.trim())}</code></pre><button type="button" class="copy">Copy</button></div>`)
    .replace(/\[\[next ([\w-]+)\]\]/g, (_, id) => {
      const f = FEATURES.find(x => x.id === id)
      if (!f) throw new Error(`Unknown feature: ${id}`)
      return `<a class="next ${f.tone}" href="/features/${id}"><span><small>Next</small><b>${f.name}</b></span>${f.tone === 'crew' ? ['scout', 'analyst', 'risk', 'trader'].map(face).join('') : eyes}</a>`
    })
}

// Tells search engines what Blinks is and which accounts are its own.
const about = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', '@id': `${SITE}/#org`, name: 'Blinks', url: `${SITE}/`, logo: `${SITE}/icon-512.png`, sameAs: [REPO, X] },
    { '@type': 'WebSite', name: 'Blinks', url: `${SITE}/`, publisher: { '@id': `${SITE}/#org` } },
    { '@type': 'SoftwareApplication', name: 'Blinks', url: `${SITE}/`, description: 'Personal AI trading agents for Robinhood Chain. Open source. Runs on your own computer.', applicationCategory: 'FinanceApplication', operatingSystem: 'macOS, Linux, Windows', license: `${REPO}/blob/main/LICENSE`, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, publisher: { '@id': `${SITE}/#org` } },
  ],
}

rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) // The dev server may be reading it
cpSync(join(here, 'static'), out, { recursive: true })
const urls: string[] = []
for (const file of readdirSync(pages, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.html'))) {
  const source = readFileSync(join(pages, file), 'utf8')
  const head = /^<!--\n?title: (.+)\ndescription: (.+)\n-->/.exec(source)
  if (!head) throw new Error(`${file} needs a title and description`)
  const [, title, description] = head
  const path = `/${file.replace(/\.html$/, '')}`.replace(/\/index$/, '/')
  const missing = path === '/404'
  if (!missing) urls.push(SITE + path)
  const slug = path === '/' || missing ? 'home' : path.replace(/^\/|\/$/g, '').replace('/', '-')
  if (!existsSync(join(here, 'static/banners', `${slug}.png`))) throw new Error(`${file} needs a banner. Run node site/banners.ts`)
  const banner = `${SITE}/banners/${slug}.png`, alt = `Blinks: ${/<h1>(.+?)<\/h1>/.exec(source)?.[1]}`
  const body = tags(source.slice(head[0].length))
  if (/\[\[/.test(body)) throw new Error(`${file} has an unknown tag`)
  mkdirSync(dirname(join(out, file)), { recursive: true })
  writeFileSync(join(out, file), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${html(title)}</title>
<meta name="description" content="${html(description)}">
${missing ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${SITE}${path}">
<meta property="og:url" content="${SITE}${path}">`}
<meta property="og:title" content="${html(title)}">
<meta property="og:description" content="${html(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Blinks">
<meta property="og:locale" content="en_US">
<meta property="og:image" content="${banner}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${html(alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@blinkschat">
<meta name="twitter:creator" content="@blinkschat">
<meta name="twitter:title" content="${html(title)}">
<meta name="twitter:description" content="${html(description)}">
<meta name="twitter:image" content="${banner}">
<meta name="twitter:image:alt" content="${html(alt)}">
<meta name="application-name" content="Blinks">
<meta name="theme-color" content="#fdfdfd" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#17171a" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
<script type="module" src="/site.js"></script>${path === '/' ? `\n<script type="application/ld+json">${JSON.stringify(about)}</script>` : ''}
</head>
<body>
${header(path)}
<main id="main">${body}</main>
${footer}
</body>
</html>
`)
}
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.sort().map(u => `<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`)
console.log(`Built ${urls.length} pages`)
