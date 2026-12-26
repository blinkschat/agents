const $ = id => document.getElementById(id)
const AGENTS = { scout: 'Scout', analyst: 'Analyst', risk: 'Risk', trader: 'Trader' }
const JOBS = { scout: 'Finds launches', analyst: 'Tests the idea', risk: 'Can veto anything', trader: 'Buys and sells' }
const DOING = { scout: 'Looking at', analyst: 'Reading', risk: 'Checking', trader: 'Trading' }
const PROVIDERS = {
  none: ['Built-in rules', 'Free. Simple, and nothing leaves your computer.'],
  openrouter: ['OpenRouter', 'Many models, paid with your own key.'],
  phala: ['Phala', 'Private models on secure hardware. Receipts are not verified yet.'],
  local: ['On your computer', 'Ollama, LM Studio or anything compatible.'],
}
/** [label, key, unit, min, max, max with real ETH] */
const RULES = [
  ['Most to spend on one token', 'maxTradeEth', 'ETH', 0.001, 0.5, 0.05], ['Most tokens held at once', 'maxOpenPositions', '', 1, 10, 5],
  ['Stop buying after losing, per day', 'dailyLossEth', 'ETH', 0.001, 1, 0.1], ['Take profit at', 'takeProfitPct', '%', 5, 1000],
  ['Stop loss at', 'stopLossPct', '%', 5, 90], ['Sell after', 'maxHoldMinutes', 'min', 1, 1440],
  ['Skip buys that move the price over', 'maxImpactPct', '%', 0.5, 20], ['Most slippage to accept', 'slippagePct', '%', 1, 20],
]
let state, view = 'room', token = '', fromSide = false, rules = 'limits', book = '', offline = false

function el(tag, cls = '', ...kids) { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k !== null && k !== undefined && k !== false && k !== '')); return e }
function button(cls, act, ...kids) { const b = el('button', cls, ...kids); b.type = 'button'; b.onclick = act; return b }
function svg(tag, attrs) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e }
function face(agent) {
  const s = svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' }), eyes = svg('g', {})
  eyes.append(svg('ellipse', { cx: 11.5, cy: 15, rx: 1.9, ry: 3.6 }), svg('ellipse', { cx: 20.5, cy: 15, rx: 1.9, ry: 3.6 }))
  s.append(svg('path', { d: 'M7.500 16.500a4 4 0 0 1 7 0M17.500 16.500a4 4 0 0 1 7 0' }), eyes)
  return el('span', `face ${agent}`, s)
}
const group = () => el('span', 'group', face('scout'), face('trader'))
/** Replaces the contents only when they changed, so focus and selection survive the live updates. */
function put(parent, ...nodes) {
  const next = el('div', '', ...nodes)
  if (parent.innerHTML !== next.innerHTML || !parent.childNodes.length) { const old = document.activeElement, i = parent.contains(old) ? [...parent.querySelectorAll('button, a')].indexOf(old) : -1; parent.replaceChildren(...next.childNodes); if (i >= 0) parent.querySelectorAll('button, a')[i]?.focus() }
}
const signed = (n, d = 1) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(d)}`
/** Dollars when there is a recent price, otherwise ETH. */
const money = (n, sign = false) => {
  const s = n < 0 ? '-' : sign ? '+' : '', v = Math.abs(n)
  return state.ethUsd ? `${s}$${(v * state.ethUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${s}${v.toFixed(4)} ETH`
}
const tone = n => n > 0.00005 ? 'up' : n < -0.00005 ? 'down' : ''
const pct = n => `${(n * 100).toFixed(1)}%`
const mins = ms => Math.max(0, Math.floor(ms / 60000))
const span = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`
const ago = t => { const m = mins(Date.now() - t); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d` }
const clock = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const link = (text, path) => { const a = el('a', '', text); a.href = `https://robinhoodchain.blockscout.com/${path}`; a.target = '_blank'; a.rel = 'noreferrer'; return a }
const facts = rows => { const d = el('dl', 'facts'); for (const [k, v] of rows) d.append(el('div', '', el('dt', '', k), el('dd', '', v))); return d }
const section = (title, ...kids) => el('section', '', el('h3', '', title), ...kids)
const held = () => [...state.live.positions.map(p => ({ ...p, lim: state.config.liveLimits, real: true })), ...state.paper.positions.map(p => ({ ...p, lim: state.config.limits, real: false }))]
const trades = () => [...state.live.trades.map(t => ({ ...t, real: true })), ...state.paper.trades.map(t => ({ ...t, real: false }))].sort((a, b) => b.at - a.at)
async function post(path, data = {}) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const reply = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(reply.error || 'That did not work. Try again.')
  return reply
}

/* ---------- Moving around ---------- */

const pane = p => { document.body.dataset.pane = p }
function go(to) { view = to; token = ''; pane('main'); draw(); for (const id of ['chat', 'trades']) $(id).scrollTop = id === 'chat' ? $(id).scrollHeight : 0; $('jump').hidden = true }
function openToken(address, inside = false) { token = address; fromSide = inside; pane('side'); drawSide(); $('side-body').scrollTop = 0; $('side-back').focus() }
$('side-back').onclick = () => { const stay = token && fromSide; token = ''; if (!stay) pane('main'); drawSide() }
$('to-side').onclick = () => { token = ''; pane('side'); drawSide(); $('side-back').focus() }
$('to-list').onclick = () => pane('list')

/* ---------- Crew list ---------- */

function drawList() {
  const { messages, thinking } = state, last = agent => messages.findLast(m => !agent || m.agent === agent)
  const row = (id, icon, name, m, text) => {
    const b = button(`person${thinking?.agent === id ? ' working' : ''}`, () => go(id), icon, el('span', '', el('span', '', el('b', '', name), m && el('time', '', ago(m.at))), el('small', '', text)))
    if (view === id) b.setAttribute('aria-current', 'page')
    return b
  }
  const l = last()
  const rows = [row('room', group(), 'Crew room', l, l ? `${AGENTS[l.agent]}: ${l.text}` : 'Quiet so far')]
  for (const id in AGENTS) { const m = last(id); rows.push(row(id, face(id), AGENTS[id], m, thinking?.agent === id ? `${DOING[id]} ${thinking.about}` : m ? m.text : JOBS[id])) }
  put($('people'), ...rows)
  $('list').classList.toggle('asleep', state.paused || offline)
  document.querySelector('[data-view=trades]').toggleAttribute('aria-current', view === 'trades')
  const { live } = state; $('wallet-state').textContent = !live.address ? '' : live.enabled ? (live.unlocked ? 'Trading' : 'Locked') : 'Off'
}
document.querySelector('[data-view=trades]').onclick = () => go('trades')

function drawHead() {
  const { thinking, paused, feed } = state, n = state.launches.length, agent = AGENTS[view]
  $('title').textContent = agent ?? (view === 'trades' ? 'Trades' : 'Crew room')
  put($('head-face'), agent ? face(view) : view === 'room' ? group() : ''); $('head-face').hidden = view === 'trades'; $('head-face').className = paused || offline ? 'asleep' : ''
  $('status').textContent = offline ? 'Blinks is not running' : view === 'trades' ? 'Every buy and sell' : paused ? 'Paused. Anything you hold still follows your limits.'
    : agent ? (thinking?.agent === view ? `${DOING[view]} ${thinking.about}` : JOBS[view])
      : thinking ? `${AGENTS[thinking.agent]} is ${DOING[thinking.agent].toLowerCase()} ${thinking.about}` : feed.lastSync ? `Watching ${n} new ${n === 1 ? 'launch' : 'launches'} on Pons` : 'Reading the last two hours on Pons'
  $('pause').textContent = paused ? 'Resume' : 'Pause'; $('pause').classList.toggle('solid', paused)
}

/* ---------- Chat ---------- */

function talks(messages) {
  const out = []
  for (const m of messages) {
    const last = out.at(-1)
    if (last && m.token && last.token?.address === m.token.address && m.at - last.at < 600_000) { last.messages.push(m); last.at = m.at } else out.push({ id: m.id, token: m.token, messages: [m], at: m.at })
  }
  return out
}
const tradeOf = m => m.agent === 'trader' && m.token ? trades().find(t => t.token === m.token.address && (m.hash ? t.hash === m.hash : Math.abs(t.at - m.at) < 5000)) : undefined
function receipt(t, m) {
  const sold = t.side === 'sell', plan = m.text.match(/Out at (.+)\.$/)?.[1]
  return el('div', 'receipt', el('div', '',
    el('p', '', `${sold ? 'Sold' : 'Bought'} ${t.symbol}`, t.real && el('span', 'tag real', 'Real'), el('span', sold ? tone(t.pnlEth) : '', sold ? money(t.pnlEth, true) : money(t.eth))),
    el('p', '', sold ? `${t.reason}. Got ${money(t.eth)} back.` : plan ? `Sells at ${plan}` : t.reason)),
  el('footer', '', button('text', () => openToken(t.token), 'View details'), t.hash && link('Transaction', `tx/${t.hash}`)))
}
function line(m, prev) {
  const same = prev?.agent === m.agent && m.at - prev.at < 300_000, t = tradeOf(m)
  const vote = m.verdict && m.agent !== 'trader' && m.confidence !== undefined
  return el('div', `line${same ? ' same' : ''}`, same ? el('span') : face(m.agent), el('div', '',
    !same && el('p', 'who', AGENTS[m.agent], el('time', '', clock(m.at))), t ? receipt(t, m) : el('p', 'bubble', m.text),
    vote && el('p', 'vote', `${m.verdict === 'trade' ? 'Would buy' : 'Would pass'}, ${m.confidence}% sure`), !t && m.hash && el('p', 'vote', link('Transaction', `tx/${m.hash}`))))
}
function drawTalk(t) {
  if (!t.token) return [el('p', 'event', t.messages[0].text)]
  const veto = t.messages.find(m => m.verdict === 'veto')
  if (veto) return [button('veto', () => openToken(t.token.address), face('risk'), el('b', '', `Vetoed ${t.token.symbol}`), el('span', '', veto.text.replace(/^Veto\. /, '')), el('time', '', clock(t.at)))]
  return [el('div', 'topic', button('', () => openToken(t.token.address), t.token.symbol)), ...t.messages.map((m, i) => line(m, t.messages[i - 1]))]
}
const drawn = new Map()
function drawChat() {
  $('chat').hidden = view === 'trades'; $('trades').hidden = view !== 'trades'
  if (view === 'trades') { $('jump').hidden = true; return drawTrades() }
  const chat = $('chat'), near = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120, log = $('log'), nodes = []
  let added = false, day = ''
  for (const t of talks(state.messages.filter(m => view === 'room' || m.agent === view))) {
    const d = new Date(t.at).toDateString()
    if (d !== day) { day = d; const key = `day ${d}`; if (!drawn.has(key)) drawn.set(key, { nodes: [el('p', 'day', new Date(t.at).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))] }); nodes.push(...drawn.get(key).nodes) }
    const key = `${view} ${t.id}`, sig = `${t.messages.length} ${t.messages.some(m => tradeOf(m)) ? state.ethUsd : ''}`, old = drawn.get(key)
    if (old?.sig !== sig) { if (old?.count !== t.messages.length) added = true; drawn.set(key, { sig, count: t.messages.length, nodes: drawTalk(t) }) }
    nodes.push(...drawn.get(key).nodes)
  }
  const { thinking } = state
  if (thinking && (view === 'room' || view === thinking.agent)) {
    const key = `${thinking.agent} ${thinking.about}`
    if (drawn.get('typing')?.sig !== key) { const dots = el('p', 'bubble dots', el('i'), el('i'), el('i')); dots.setAttribute('aria-label', 'Thinking'); drawn.set('typing', { sig: key, nodes: [el('div', 'line working', face(thinking.agent), el('div', '', el('p', 'who', AGENTS[thinking.agent], el('time', '', `on ${thinking.about}`)), dots))] }) }
    nodes.push(...drawn.get('typing').nodes)
  }
  if (!nodes.length) nodes.push(nothing())
  if (nodes.length !== log.children.length || nodes.some((n, i) => log.children[i] !== n)) log.replaceChildren(...nodes)
  if (near) { chat.scrollTop = chat.scrollHeight; $('jump').hidden = true } else if (added) $('jump').hidden = false
}
function nothing() {
  const [icon, title, text] = state.paused ? [group(), 'The crew is paused', 'Press Resume and they will go back to watching Pons.']
    : AGENTS[view] ? [face(view), `Nothing from ${AGENTS[view]} yet`, `Messages show up here once a launch reaches ${state.minHolders} holders.`]
      : [group(), 'Waiting for a launch worth discussing', `Most launches never get going. The crew starts talking when one reaches ${state.minHolders} holders.`]
  return el('div', `nothing${state.paused ? ' asleep' : ''}`, icon, el('h2', '', title), el('p', '', text))
}

/* ---------- Trades ---------- */

function drawTrades() {
  const both = state.live.trades.length > 0, real = both && (book || (state.live.enabled ? 'real' : 'pretend')) === 'real'
  const list = trades().filter(t => t.real === real), closed = list.filter(t => t.side === 'sell'), total = closed.reduce((a, t) => a + (t.pnlEth ?? 0), 0)
  const tab = (id, name) => { const b = button('', () => { book = id; drawTrades() }, name); b.setAttribute('aria-pressed', (id === 'real') === real); return b }
  const head = el('tr', '', ...['Token', 'Amount', 'Result', 'Reason', 'Time'].map((h, i) => el('th', ['', 'num', 'num', 'why', 'num'][i], h)))
  const nodes = !list.length ? [el('div', 'nothing', el('h2', '', 'No trades yet'), el('p', '', 'Analyst and Risk both have to agree before Trader buys.'))] : [
    el('div', 'sums', el('p', '', el('b', tone(total), closed.length ? money(total, true) : money(0)), 'Result'), el('p', '', el('b', '', String(closed.length)), 'Closed'), el('p', '', el('b', '', String(closed.filter(t => t.pnlEth > 0).length)), 'Won')),
    el('table', '', el('thead', '', head), el('tbody', '', ...list.map(t => el('tr', '',
      el('td', '', button('text', () => openToken(t.token), t.symbol), el('small', '', t.side === 'buy' ? 'Buy' : 'Sell')), el('td', 'num', money(t.eth), t.feeEth > 0 && el('small', '', `Fee ${money(t.feeEth)}`)),
      el('td', `num ${t.side === 'sell' ? tone(t.pnlEth) : ''}`, t.side === 'sell' ? money(t.pnlEth, true) : ''), el('td', 'why', t.reason), el('td', 'num', clock(t.at), el('small', '', new Date(t.at).toLocaleDateString([], { month: 'short', day: 'numeric' })))))))]
  const sig = JSON.stringify([real, both, state.ethUsd, list.length, list[0]?.at])
  if ($('trades').dataset.sig === sig) return
  $('trades').dataset.sig = sig
  $('trades').replaceChildren(el('div', '', both && el('div', 'tabs', tab('pretend', 'Pretend money'), tab('real', 'Real money')), ...nodes))
}

/* ---------- Right panel: portfolio, agent or token ---------- */

function drawSide() {
  const agent = !token && AGENTS[view]
  $('portfolio').hidden = !!token || !!agent; $('agent').hidden = !agent; $('token').hidden = !token
  $('side-title').textContent = token ? symbolOf(token) : agent ? 'About' : 'Portfolio'
  $('side-back').hidden = !token && !matchMedia('(max-width: 1120px)').matches
  if (token) drawToken(); else if (agent) drawAgent(); else drawPortfolio()
  const m = state.live.enabled ? state.live : state.paper; $('to-side').textContent = money(m.equity); $('to-side').setAttribute('aria-label', `Portfolio, ${money(m.equity)} ${state.live.enabled ? 'real' : 'pretend'}`)
}
/** Live updates rebuild these lists only when something visible changed. Clicks are read from data-token. */
const asset = (address, ...cells) => { const b = el('button', 'asset', ...cells); b.type = 'button'; b.dataset.token = address; return b }
$('portfolio').onclick = e => { const b = e.target.closest('[data-token]'); if (b) openToken(b.dataset.token, true) }
function drawPortfolio() {
  const { live, paper } = state, real = live.enabled, m = real ? live : paper, day = tone(m.dayPnl)
  $('money-label').textContent = 'Balance'; $('money-kind').textContent = real ? 'Real money' : 'Pretend money'; $('money-kind').classList.toggle('real', real)
  $('money-total').textContent = money(m.equity)
  put($('money-day'), el('b', day, day ? `${money(m.dayPnl, true)} today` : 'No change today'), state.ethUsd && el('span', '', `  ${m.equity.toFixed(4)} ETH`))
  $('go-real').textContent = !live.address ? 'Trade with real money' : !real ? 'Open wallet' : live.unlocked ? 'Open wallet' : 'Unlock wallet'
  drawChart([...m.curve, [Date.now(), m.equity]])

  const mine = held(), both = live.positions.length && paper.positions.length
  $('sell-all').hidden = !mine.length
  put($('positions'), ...(mine.length ? mine.map(p => { const change = (p.valueEth / p.costEth - 1) * 100, left = p.lim.maxHoldMinutes - mins(Date.now() - p.openedAt)
    return asset(p.token, el('b', '', p.symbol), el('span', '', money(p.valueEth)), el('small', '', `${left > 0 ? `${span(left)} left` : 'Selling'}${both ? p.real ? ', real' : ', pretend' : ''}`), el('span', tone(change), `${signed(change)}%`)) }) : [el('p', 'calm', 'Nothing right now.')]))

  const have = new Set(mine.map(p => p.token)), young = l => Date.now() - l.launchedAt < 90 * 60_000
  const close = state.launches.filter(l => l.holders > 0 && young(l) && !have.has(l.token)).sort((a, b) => b.holders - a.holders).slice(0, 6)
  const rest = state.launches.filter(l => !close.includes(l) && !have.has(l.token))
  put($('watching'), ...(close.length ? close.map(l => asset(l.token, el('b', '', l.symbol), el('span', '', `${l.multiple.toFixed(2)}x`),
    el('small', l.holders >= state.minHolders && l.failed.length ? 'down' : '', l.holders < state.minHolders ? `${l.holders} of ${state.minHolders} holders` : l.failed[0] ?? `${l.holders} holders`), el('small', '', span(mins(Date.now() - l.launchedAt)))))
    : [el('p', 'calm', state.feed.lastSync ? 'No launch has holders right now.' : 'Reading the chain.')]))
  $('rest').hidden = !rest.length; $('rest').querySelector('summary').textContent = `${rest.length} with no activity`
  if ($('rest').open) put($('rest').querySelector('div'), ...rest.map(l => asset(l.token, el('b', '', l.symbol), el('small', '', span(mins(Date.now() - l.launchedAt))))))
}
$('rest').ontoggle = () => state && drawPortfolio()

let plot = []
function drawChart(points) {
  plot = points; const show = points.length > 1; $('chart').hidden = $('chart-note').hidden = !show
  if (!show) return
  const values = points.map(p => p[1]), top = Math.max(...values), low = Math.min(...values), pad = Math.max(top - low, top * 0.01, 1e-6), mid = (top + low) / 2
  const t0 = points[0][0], wide = points.at(-1)[0] - t0 || 1
  for (const p of points) { p.x = (p[0] - t0) / wide; p.y = 0.5 - (p[1] - mid) / pad * 0.9 }
  $('chart').querySelector('path').setAttribute('d', points.map((p, i) => `${i ? 'L' : 'M'}${(p.x * 300).toFixed(1)} ${(p.y * 72).toFixed(1)}`).join(''))
  $('chart').querySelector('svg').setAttribute('aria-label', `Balance went from ${money(values[0])} at ${clock(t0)} to ${money(values.at(-1))} now`)
  $('chart-note').textContent = wide > 23 * 3_600_000 ? 'Last 24 hours' : `Since ${clock(t0)}`
}
$('chart').onpointermove = e => {
  const box = $('chart').getBoundingClientRect(), x = (e.clientX - box.left) / box.width, p = plot.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)
  $('chart').querySelector('i').style.left = `${p.x * 100}%`; const tip = $('chart').querySelector('span'); tip.textContent = `${money(p[1])} at ${clock(p[0])}`; tip.style.left = `${Math.min(76, Math.max(24, p.x * 100))}%`; $('chart').classList.add('on')
}
$('chart').onpointerleave = () => $('chart').classList.remove('on')

function drawAgent() {
  const { config, thinking } = state, id = view, today = new Date().toDateString(), mine = state.messages.filter(m => m.agent === id && new Date(m.at).toDateString() === today)
  const lim = state.live.enabled ? config.liveLimits : config.limits, count = f => String(mine.filter(f).length)
  const model = config.provider !== 'none' && state.ready ? config.model : 'Built-in rules'
  const all = trades().filter(t => new Date(t.at).toDateString() === today)
  const stats = { scout: [['Launches raised', count(() => true)]], analyst: [['Would buy', count(m => m.verdict === 'trade')], ['Would pass', count(m => m.verdict === 'pass')]],
    risk: [['Vetoed', count(m => m.verdict === 'veto')], ['Would buy', count(m => m.verdict === 'trade')], ['Would pass', count(m => m.verdict === 'pass')]], trader: [['Buys', String(all.filter(t => t.side === 'buy').length)], ['Sells', String(all.filter(t => t.side === 'sell').length)]] }[id]
  const how = {
    scout: ['Reads every new Pons launch', `Waits until one has ${state.minHolders} holders`, 'Only raises tokens 2 to 90 minutes old'],
    analyst: ['Weighs buying against selling', 'Checks how far the price already ran', 'Has to be at least 60% sure, or nobody buys'],
    risk: ['Vetoes if the creator holds over 10%', 'Vetoes if another wallet holds over 8%', 'Vetoes if ten wallets hold over 35%', 'Vetoes if the first 3 seconds bought over 20%', 'Vetoes under 3 sells, so you can get out', 'Vetoes creator tax over 3%', 'Vetoes creators with over 3 launches a week', 'Has to be at least 60% sure, or nobody buys'],
    trader: [`Spends up to ${money(lim.maxTradeEth)} on one token`, `Holds at most ${lim.maxOpenPositions} tokens`, `Sells at +${lim.takeProfitPct}%, -${lim.stopLossPct}% or after ${lim.maxHoldMinutes} min`, `Stops buying after losing ${money(lim.dailyLossEth)} in a day`],
  }[id]
  put($('agent'), el('div', `who-card${state.paused ? ' asleep' : thinking?.agent === id ? ' working' : ''}`, face(id), el('div', '', el('b', '', AGENTS[id]), el('p', '', JOBS[id]))),
    section('Today', facts(stats)), section('How it works', el('ul', 'can', ...how.map(t => el('li', '', t)))),
    section('Runs on', facts([['Thinking', id === 'trader' ? 'Fixed code, no AI' : model], id === 'risk' && ['Vetoes', 'Fixed code, no AI']].filter(Boolean)), button('', null, id === 'trader' ? 'Change limits' : 'Change model')))
}
$('agent').onclick = e => { if (e.target.closest('button')) openSettings() }

const symbolOf = a => (state.launches.find(l => l.token === a) ?? held().find(p => p.token === a) ?? trades().find(t => t.token === a))?.symbol ?? state.messages.find(m => m.token?.address === a)?.token.symbol ?? 'Token'
function drawToken() {
  const l = state.launches.find(x => x.token === token), kids = []
  for (const p of held().filter(p => p.token === token)) {
    const change = (p.valueEth / p.costEth - 1) * 100, at = change <= 0 ? 50 * (1 + change / p.lim.stopLossPct) : 50 + 50 * change / p.lim.takeProfitPct, left = p.lim.maxHoldMinutes - mins(Date.now() - p.openedAt)
    const dot = el('i'); dot.style.setProperty('--at', `${Math.min(100, Math.max(0, at)).toFixed(1)}%`)
    kids.push(el('section', '', el('p', 'label', 'You hold', el('span', `tag${p.real ? ' real' : ''}`, p.real ? 'Real money' : 'Pretend money')), el('p', 'worth', el('b', '', money(p.valueEth)), el('span', tone(change), `${signed(change)}%`)), el('div', 'track', dot),
      el('p', 'ends', el('span', '', `Sells at -${p.lim.stopLossPct}%`), el('span', '', left > 0 ? `${span(left)} left` : 'Selling'), el('span', '', `+${p.lim.takeProfitPct}%`))))
  }
  const name = { scout: m => m.verdict ? `Scout ${m.verdict === 'trade' ? 'liked it' : 'was not sure'}` : 'Scout raised it', analyst: m => `Analyst said ${m.verdict === 'trade' ? 'buy' : 'pass'}`, risk: m => m.verdict === 'veto' ? 'Risk vetoed it' : `Risk said ${m.verdict === 'trade' ? 'buy' : 'pass'}`, trader: m => { const t = tradeOf(m); return t ? t.side === 'buy' ? `Bought for ${money(t.eth)}` : `Sold for ${money(t.eth)}` : m.verdict === 'pass' ? 'Trader passed' : 'Trader' } }
  const steps = state.messages.filter(m => m.token?.address === token).map(m => el('li', '', face(m.agent), el('div', '', el('b', '', name[m.agent](m)), el('time', '', clock(m.at))), el('p', '', m.text)))
  if (l) steps.unshift(el('li', '', el('span', 'mark'), el('div', '', el('b', '', 'Launched on Pons'), el('time', '', clock(l.launchedAt)))))
  if (steps.length) kids.push(section('Timeline', el('ol', 'steps', ...steps)))
  if (l?.checked) kids.push(section('Numbers', facts([['Price since launch', `${l.multiple.toFixed(2)}x`], ['Market cap', money(l.marketCapEth)], ['Holders', String(l.holders)], ['Buys and sells', `${l.buys} and ${l.sells}`], ['Creator holds', pct(l.creatorShare)], ['Largest other wallet', pct(l.topHolderShare)], ['Top ten wallets', pct(l.topTenShare)], ['Bought in first 3 seconds', pct(l.earlyShare)]])))
  kids.push(el('p', '', link('Open in block explorer', `token/${token}`)))
  put($('token'), ...kids)
}

function drawBanner() {
  const { live, feed, config } = state
  const text = offline ? 'Blinks stopped. Start it again in your terminal.'
    : live.positions.length && !live.unlocked ? 'You hold real tokens and nobody can sell them. Unlock the wallet.'
      : live.enabled && !live.unlocked ? 'Real trading is waiting for you to unlock the wallet.'
        : feed.error ? `Cannot reach Robinhood Chain. Trying again. ${feed.error}`
          : live.address && live.error ? `Cannot check your wallet. Trying again. ${live.error}`
            : state.providers[config.provider].needsKey && !config.hasKey ? 'Add an API key in Settings. Until then the crew uses built-in rules.'
              : state.notice ? `The model had a problem. ${state.notice}` : ''
  $('banner').textContent = text; $('banner').hidden = !text
}
function draw() { if (!state) return; drawBanner(); drawList(); drawHead(); drawSide(); drawChat(); if ($('wallet').open) drawWallet() }

/* ---------- Wallet: one step at a time ---------- */

function walletStep() {
  const { live, config } = state
  if (!live.address) return 'none'
  if (!live.unlocked && (live.enabled || live.positions.length)) return 'locked'
  if (live.enabled) return 'on'
  return live.cash < config.liveLimits.maxTradeEth + 0.0005 ? 'empty' : 'ready'
}
function drawWallet() {
  const { live, config } = state, step = walletStep(), need = config.liveLimits.maxTradeEth
  const [title, text, go] = {
    none: ['Make a trading wallet', 'It is new, separate from your main wallet, and lives only on this computer. Your passphrase locks it.', 'Make wallet'],
    empty: ['Send it some ETH', `Use Robinhood Chain, and only what you can afford to lose. ${need} ETH${state.ethUsd ? ` (about ${money(need)})` : ''} covers one trade. This page notices when it arrives.`, ''],
    ready: [`${money(live.cash)} ready`, `Real trading is off. Turn it on and the crew can spend this without asking you. Keep this computer plugged in with the lid open, because nothing can be sold while it sleeps.${live.fee.on ? ` Blinks takes ${feePct(live.fee.bps)} of each buy and each sell.` : ''}`, 'Turn on real trading'],
    on: [`${money(live.cash)}, trading`, live.cash < need + 0.0005 ? 'That is too little for another buy. Add ETH on Robinhood Chain, or lower the amount in Settings.' : `The crew may spend up to ${need} ETH${state.ethUsd ? ` (about ${money(need)})` : ''} per token. Keep Blinks open, or nobody can sell.`, ''],
    locked: ['Unlock your wallet', live.positions.length ? 'You hold real tokens. Your sell rules only work while it is unlocked.' : 'Real trading continues once it is unlocked.', 'Unlock'],
  }[step]
  $('wallet-title').textContent = title; $('wallet-text').textContent = text; $('wallet-go').textContent = go; $('wallet-go').hidden = !go
  $('wallet-address').hidden = step === 'none' || step === 'locked'; $('wallet-address').querySelector('code').textContent = live.address
  $('pass-field').hidden = !go; $('repeat-field').hidden = step !== 'none'
  $('agree-field').hidden = step !== 'none' && step !== 'ready'
  $('agree-field').querySelector('span').textContent = step === 'none' ? 'I wrote the passphrase down. Nobody can recover it for me.' : 'I understand I could lose all of it.'
  $('wallet-more').hidden = !live.enabled && !live.unlocked; $('live-off').hidden = !live.enabled; $('lock').hidden = !live.unlocked
  $('backup').hidden = step === 'none'
  drawFee()
}
const feePct = bps => `${bps / 100}%`
const whole = n => Math.floor(n).toLocaleString('en-US')
/** The swap fee this wallet pays, and what the next $BLINKS discount needs. */
function drawFee() {
  const { fee } = state.live, box = $('fee'), next = fee.tiers.find(t => t.off > fee.off)
  box.hidden = !fee.on || !state.live.address
  if (box.hidden) return
  const rows = [['Each buy and each sell', feePct(fee.bps)]]
  if (fee.token) {
    if (fee.off) rows.push(['Holder discount', `${fee.off}% off ${feePct(fee.full)}`])
    rows.push(['$BLINKS in this wallet', whole(fee.held)])
    if (next) rows.push([`Needed for ${next.off}% off`, whole(next.hold)])
  }
  const sig = JSON.stringify(rows)
  if (box.dataset.sig === sig) return
  box.dataset.sig = sig
  box.querySelector('summary').textContent = `Blinks fee: ${feePct(fee.bps)}`
  box.querySelector('dl').replaceChildren(...rows.map(([k, v]) => el('div', '', el('dt', '', k), el('dd', '', v))))
  box.querySelector('p').textContent = `Taken in ETH inside each real trade. A trade that fails pays no fee, only gas.${fee.token ? ' Only $BLINKS held in this trading wallet counts.' : ''}`
}
function clearWallet() {
  for (const id of ['passphrase', 'repeat', 'reveal-pass']) $(id).value = ''
  $('agree').checked = false; $('key').textContent = ''; $('key').hidden = true; $('backup').open = $('fee').open = false
  $('wallet-error').textContent = $('reveal-error').textContent = ''
}
async function busy(button, where, work) {
  $(where).textContent = ''; button.disabled = true
  try { await work() } catch (e) { $(where).textContent = e.message } finally { button.disabled = false }
}
$('go-real').onclick = $('menu-wallet').onclick = () => { if (state) { clearWallet(); drawWallet(); $('wallet').showModal() } }
$('wallet').onclose = clearWallet
$('wallet').querySelector('form').onsubmit = e => {
  e.preventDefault()
  busy($('wallet-go'), 'wallet-error', async () => {
    const step = walletStep(), passphrase = $('passphrase').value
    if (!passphrase) throw new Error('Enter your passphrase.')
    if (step === 'none' && passphrase !== $('repeat').value) throw new Error('The two passphrases are different.')
    if ((step === 'none' || step === 'ready') && !$('agree').checked) throw new Error('Tick the box first.')
    await post({ none: '/api/wallet/create', locked: '/api/wallet/unlock', ready: '/api/live' }[step], { passphrase, on: true })
    clearWallet()
  })
}
$('copy').onclick = async () => { await navigator.clipboard.writeText(state.live.address); $('copy').textContent = 'Copied'; setTimeout(() => { $('copy').textContent = 'Copy address' }, 1500) }
$('live-off').onclick = e => busy(e.currentTarget, 'wallet-error', () => post('/api/live', { on: false }))
$('lock').onclick = e => busy(e.currentTarget, 'wallet-error', async () => { if (!state.live.positions.length || confirm('You hold real tokens. While the wallet is locked, nobody can sell them. Lock it anyway?')) await post('/api/wallet/lock') })
$('reveal').onclick = e => busy(e.currentTarget, 'reveal-error', async () => {
  const { key } = await post('/api/wallet/reveal', { passphrase: $('reveal-pass').value })
  $('reveal-pass').value = ''; $('key').textContent = key; $('key').hidden = false
})

/* ---------- Settings ---------- */

$('providers').append(...Object.entries(PROVIDERS).map(([id, [name, about]]) => { const i = el('input'); i.type = 'radio'; i.name = 'provider'; i.value = id; return el('label', 'choice', i, el('span', '', el('b', '', name), about)) }))
for (const account of ['limits', 'liveLimits']) {
  const box = el('div', 'rows'); box.dataset.account = account
  for (const [label, key, unit, min, max, cap] of RULES) {
    if (key === 'slippagePct' && account === 'limits') continue
    const i = el('input'), top = account === 'liveLimits' && cap || max, name = el('label', '', label), usd = el('small')
    Object.assign(i, { type: 'number', min, max: top, step: ['maxOpenPositions', 'maxHoldMinutes'].includes(key) ? 1 : 'any', id: `${account}-${key}`, title: `${min} to ${top}` }); i.dataset.key = key; name.htmlFor = i.id
    if (unit === 'ETH') i.oninput = () => { usd.textContent = state.ethUsd && i.value ? money(i.valueAsNumber) : '' }
    box.append(el('div', 'row', name, el('span', '', usd, i, el('em', '', unit))))
  }
  $('rules').append(box)
}
const provider = () => document.querySelector('[name=provider]:checked').value
function showSettings() {
  const p = provider(), saved = p === state.config.provider && state.config.hasKey
  const show = { key: state.providers[p].needsKey, url: p === 'local', model: p !== 'none' }
  for (const e of $('settings').querySelectorAll('[data-for]')) e.hidden = !show[e.dataset.for]
  $('api-key').placeholder = saved ? 'Saved. Leave empty to keep it.' : ''; $('forget').hidden = !saved
  for (const e of $('rules').children) e.hidden = e.dataset.account !== rules
  for (const b of $('settings').querySelectorAll('[data-rules]')) b.setAttribute('aria-pressed', b.dataset.rules === rules)
  $('reset').hidden = rules !== 'limits'
}
function openSettings() {
  if (!state) return
  const c = state.config
  document.querySelector(`[name=provider][value=${c.provider}]`).checked = true
  $('model').value = c.model; $('base-url').value = c.baseUrl; $('api-key').value = ''; $('max-calls').value = c.maxCallsPerDay; $('settings-error').textContent = ''
  for (const i of $('rules').querySelectorAll('input')) { i.value = c[i.closest('[data-account]').dataset.account][i.dataset.key]; i.oninput?.() }
  rules = state.live.enabled ? 'liveLimits' : 'limits'; showSettings(); $('settings').showModal()
}
$('open-settings').onclick = openSettings
$('providers').onchange = () => { const p = state.providers[provider()]; $('model').value = p.model; $('base-url').value = p.baseUrl; showSettings() }
for (const b of document.querySelectorAll('[data-rules]')) b.onclick = () => { rules = b.dataset.rules; showSettings() }
$('settings').querySelector('form').onsubmit = e => {
  e.preventDefault()
  const read = account => Object.fromEntries([...$('rules').querySelectorAll(`[data-account=${account}] input`)].map(i => [i.dataset.key, i.valueAsNumber]))
  busy(e.submitter ?? $('reset'), 'settings-error', async () => {
    await post('/api/config', { provider: provider(), model: $('model').value, baseUrl: $('base-url').value, apiKey: $('api-key').value, maxCallsPerDay: $('max-calls').valueAsNumber, limits: read('limits'), liveLimits: read('liveLimits') })
    $('api-key').value = ''; $('settings').close()
  })
}
$('settings').addEventListener('invalid', e => { const a = e.target.closest?.('[data-account]'); if (a && a.hidden) { rules = a.dataset.account; showSettings() } }, true)
$('forget').onclick = e => busy(e.currentTarget, 'settings-error', async () => { await post('/api/forget-key'); $('settings').close() })
$('reset').onclick = e => { if (confirm('Start over with 1 pretend ETH? This clears your pretend trades.')) busy(e.currentTarget, 'settings-error', async () => { await post('/api/reset'); $('settings').close() }) }

/* ---------- Everything else ---------- */

for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close()
for (const d of document.querySelectorAll('dialog')) d.onclick = e => { if (e.target === d) d.close() }
$('pause').onclick = () => post('/api/pause', { paused: !state.paused }).catch(e => alert(e.message))
$('sell-all').onclick = async e => {
  const n = state.live.positions.length
  if (!confirm(n ? `Sell everything and pause? This sends real trades for ${n} token${n > 1 ? 's' : ''}.` : 'Sell everything and pause?')) return
  const b = e.currentTarget; b.disabled = true
  try { await post('/api/sell-all') } catch (err) { alert(err.message) } finally { b.disabled = false }
}
$('jump').onclick = () => { $('chat').scrollTop = $('chat').scrollHeight; $('jump').hidden = true }
$('chat').onscroll = () => { const c = $('chat'); if (c.scrollHeight - c.scrollTop - c.clientHeight < 40) $('jump').hidden = true }

const events = new EventSource('/api/events')
events.onmessage = e => { state = JSON.parse(e.data); offline = false; draw() }
events.onerror = () => { offline = true; if (state) { drawBanner(); drawList(); drawHead() } else $('status').textContent = 'Blinks is not running' }
