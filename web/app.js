const $ = id => document.getElementById(id)
const ROOMS = {
  trenches: { about: 'Every launch the agents discuss', show: () => true },
  risk: { about: 'Votes and vetoes from Risk', show: m => m.channel === 'risk' },
  trades: { about: 'Paper buys, sells and passes', show: m => m.channel === 'trades' },
}
const AGENTS = {
  scout: ['Scout', 'Finds new launches'], analyst: ['Analyst', 'Argues both sides'],
  risk: ['Risk', 'Can veto any trade'], trader: ['Trader', 'Buys and sells on paper'],
}
const NOTES = {
  none: 'Agents use simple built-in rules. Nothing is sent to a model.',
  openrouter: 'Prompts go to OpenRouter and the model host it picks. You pay with your own key.',
  phala: 'Models run inside secure hardware at Phala. This version does not verify the hardware receipts yet.',
  local: 'Works with Ollama, LM Studio or any OpenAI-compatible server. Nothing leaves your network if the address is local.',
}
let state, room = 'trenches', lastId = 0, offline = false
const seen = { risk: 0, trades: 0 }

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e }
function svg(tag, attrs) { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e }
function face(agent = '', awake = false) {
  const f = el('span', `face ${agent} ${awake ? 'awake' : ''}`), s = svg('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true' })
  s.append(svg('path', { d: 'M7 18a4.5 4.5 0 0 1 7 0M18 18a4.5 4.5 0 0 1 7 0' }), svg('ellipse', { cx: 11, cy: 16, rx: 2, ry: 3.1 }), svg('ellipse', { cx: 21, cy: 16, rx: 2, ry: 3.1 }))
  f.append(s); return f
}
const signed = (n, d = 4) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}`
const ago = t => { const m = Math.max(0, Math.floor((Date.now() - t) / 60000)); return m < 1 ? 'now' : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m` }
const tone = n => n > 0.00005 ? 'up' : n < -0.00005 ? 'down' : ''

async function post(path, data = {}) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Request failed')
}

function message(m) {
  const row = el('article', 'msg'), box = el('div'), who = el('div', 'who')
  who.append(el('b', '', AGENTS[m.agent][0]), ` ${new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`)
  if (m.source === 'rules') who.append(' · built-in rules')
  box.append(who, el('div', 'bubble', m.text))
  const chips = el('div', 'chips')
  if (m.token) { const a = el('a', 'chip', m.token.symbol); a.href = `https://robinhoodchain.blockscout.com/token/${m.token.address}`; a.target = '_blank'; a.rel = 'noreferrer'; a.title = m.token.address; chips.append(a) }
  if (m.verdict) chips.append(el('span', `chip ${m.verdict}`, ({ trade: 'Trade', pass: 'Pass', veto: 'Veto' })[m.verdict] + (m.confidence === undefined ? '' : ` ${m.confidence}`)))
  if (chips.childElementCount) box.append(chips)
  row.append(face(m.agent), box)
  return row
}

function drawChat(rebuild) {
  const chat = $('chat'), log = $('log'), near = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 90
  const visible = state.messages.filter(ROOMS[room].show)
  if (rebuild) { log.replaceChildren(); lastId = 0 }
  if (!visible.length) {
    if (!log.querySelector('.empty')) {
      const e = el('div', 'empty'); e.append(face('', true), el('b', '', 'Eyes open'), el('p', '', `Agents speak up once a launch is two minutes old and has at least ${state.minHolders} holders.`)); log.replaceChildren(e)
    }
    return
  }
  log.querySelector('.empty')?.remove()
  const fresh = visible.filter(m => m.id > lastId)
  let prev = visible[visible.length - fresh.length - 1]
  for (const m of fresh) {
    if (!prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString()) log.append(el('div', 'day', new Date(m.at).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })))
    log.append(message(m)); prev = m
  }
  lastId = visible.at(-1).id
  if (fresh.length && (near || rebuild)) chat.scrollTop = chat.scrollHeight
  else if (fresh.length) $('jump').hidden = false
}

function drawRooms() {
  $('rooms').replaceChildren(...Object.keys(ROOMS).map(id => {
    const b = el('button', '', `# ${id}`); b.type = 'button'
    if (id === room) b.setAttribute('aria-current', 'page')
    const n = id in seen && id !== room ? state.messages.filter(m => ROOMS[id].show(m) && m.id > seen[id]).length : 0
    if (n) b.append(el('span', 'unread', n > 99 ? '99+' : n))
    b.onclick = () => { room = id; $('jump').hidden = true; draw(true) }
    return b
  }))
  if (room in seen) seen[room] = state.messages.at(-1)?.id ?? 0
  $('room-name').textContent = `# ${room}`; $('room-about').textContent = ROOMS[room].about
}

let agentsKey = ''
function drawAgents() {
  const t = state.thinking, key = `${t?.agent}:${t?.about}:${state.paused}`
  if (key === agentsKey) return
  agentsKey = key
  $('agents').replaceChildren(...Object.entries(AGENTS).map(([id, [name, job]]) => {
    const li = el('li'), d = el('div'), busy = t?.agent === id
    d.append(name, el('small', '', busy ? `Looking at ${t.about}` : job)); li.append(face(id, busy), d); return li
  }))
  $('dock-face').replaceChildren(face(t?.agent ?? '', !!t))
}

function row(a, b, c, d, cls = ['', '', '', '']) {
  const r = el('div', 'row')
  r.append(el('b', cls[0], a), el('span', cls[1], b), el('small', cls[2], c), el('small', cls[3], d)); return r
}

function drawMarket() {
  const { positions } = state.paper
  $('positions').replaceChildren(...(positions.length ? positions.map(p => {
    const pnl = p.valueEth - p.costEth
    return row(p.symbol, `${p.valueEth.toFixed(4)} ETH`, `Held ${ago(p.openedAt)}`, `${signed(pnl / p.costEth * 100, 1)}%`, ['', '', '', tone(pnl)])
  }) : [el('p', 'none', 'Nothing open.')]))
  $('launches').replaceChildren(...(state.launches.length ? state.launches.map(l => {
    const r = row(l.symbol, `${l.multiple.toFixed(2)}x`, `${ago(l.launchedAt)} · ${l.holders} holders`, l.failed.length ? `${l.failed.length} flag${l.failed.length > 1 ? 's' : ''}` : l.holders < state.minHolders ? 'Too small' : 'No flags', ['', '', '', l.failed.length ? 'down' : ''])
    r.title = [l.name, l.token, ...l.failed].join('\n'); return r
  }) : [el('p', 'none', state.feed.lastSync ? 'No ETH launches in the last two hours.' : 'Reading the chain.')]))
}

function drawStatus() {
  const { paper, feed, thinking, paused } = state
  $('equity').textContent = `${paper.equity.toFixed(4)} ETH`
  $('pnl').textContent = `${signed(paper.dayPnl)} today`; $('pnl').className = `pnl ${tone(paper.dayPnl)}`
  $('pause').textContent = paused ? 'Resume' : 'Pause'; $('sell-all').disabled = !paper.positions.length
  $('dock-text').textContent = offline ? 'Blinks is not running' : thinking ? `${AGENTS[thinking.agent][0]} is looking at ${thinking.about}` : paused ? 'Paused. Open positions still follow your exit limits.'
    : feed.lastSync ? `Watching Pons, block ${feed.block.toLocaleString('en-US')}` : 'Reading the last two hours of launches'
  const needsKey = state.providers[state.config.provider].needsKey && !state.config.hasKey
  const note = offline ? 'Lost contact with Blinks. Check the terminal where you started it.' : feed.error ? `Cannot reach Robinhood Chain. Retrying. ${feed.error}` : needsKey ? 'Add an API key in Settings. Until then the agents use built-in rules.'
    : state.notice ? `Model problem: ${state.notice}` : ''
  $('banner').textContent = note; $('banner').hidden = !note
}

function draw(rebuild = false) { drawRooms(); drawAgents(); drawMarket(); drawStatus(); drawChat(rebuild) }

function showFields() {
  const p = $('provider').value
  $('provider-note').textContent = NOTES[p]
  const show = (sel, on) => document.querySelectorAll(sel).forEach(e => { e.hidden = !on })
  show('[data-model]', p !== 'none'); show('[data-local]', p === 'local'); show('[data-key]', state.providers[p].needsKey)
  const saved = p === state.config.provider && state.config.hasKey
  $('api-key').placeholder = saved ? 'Saved. Leave empty to keep it' : 'Paste your key'
  if (!saved) $('forget').hidden = true
}
function openSettings() {
  const c = state.config
  $('provider').replaceChildren(...Object.entries(state.providers).map(([id, p]) => { const o = el('option', '', p.label); o.value = id; return o }))
  $('provider').value = c.provider; $('model').value = c.model; $('base-url').value = c.baseUrl; $('api-key').value = ''; $('max-calls').value = c.maxCallsPerDay
  document.querySelectorAll('[data-limit]').forEach(i => { i.value = c.limits[i.dataset.limit] })
  $('settings-error').textContent = ''; showFields(); $('settings').showModal()
}
$('open-settings').onclick = () => state && openSettings()
$('provider').onchange = () => { const p = state.providers[$('provider').value]; $('model').value = p.model; $('base-url').value = p.baseUrl; showFields() }
$('cancel').onclick = () => $('settings').close()
$('forget').onclick = async () => { await post('/api/forget-key'); $('settings').close() }
$('reset').onclick = async () => { if (confirm('Reset the paper account to 1 ETH? This clears positions and trade history.')) { await post('/api/reset'); $('settings').close() } }
$('settings-form').onsubmit = async e => {
  e.preventDefault()
  const limits = Object.fromEntries([...document.querySelectorAll('[data-limit]')].map(i => [i.dataset.limit, i.valueAsNumber]))
  try {
    await post('/api/config', { provider: $('provider').value, model: $('model').value, baseUrl: $('base-url').value, apiKey: $('api-key').value, maxCallsPerDay: $('max-calls').valueAsNumber, limits })
    $('api-key').value = ''; $('settings').close()
  } catch (err) { $('settings-error').textContent = err.message }
}
$('pause').onclick = () => post('/api/pause', { paused: !state.paused })
$('sell-all').onclick = () => { if (confirm('Sell every paper position and pause the agents?')) post('/api/sell-all') }
$('jump').onclick = () => { $('chat').scrollTop = $('chat').scrollHeight; $('jump').hidden = true }
$('chat').onscroll = () => { const c = $('chat'); if (c.scrollHeight - c.scrollTop - c.clientHeight < 40) $('jump').hidden = true }
$('toggle-market').onclick = () => { const open = $('market').classList.toggle('open'); $('toggle-market').setAttribute('aria-expanded', open); $('toggle-market').textContent = open ? 'Close' : 'Market' }
$('logo').append(face())

const events = new EventSource('/api/events')
events.onmessage = e => {
  const first = !state; state = JSON.parse(e.data); offline = false
  if (first) for (const id in seen) seen[id] = state.messages.at(-1)?.id ?? 0
  draw(first)
}
events.onerror = () => { offline = true; if (state) drawStatus(); else $('dock-text').textContent = 'Blinks is not running' }
