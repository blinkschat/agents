const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)]
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = ms => new Promise(r => setTimeout(r, ms))

/** Plays a short CSS animation again, even if it just ran. */
const play = (el, name) => { el.classList.remove(name); void el.getBoundingClientRect(); el.classList.add(name); el.addEventListener('animationend', () => el.classList.remove(name), { once: true }) }

// Every pair of eyes on screen follows the pointer.
if (!calm && matchMedia('(pointer: fine)').matches) {
  const seen = new Set()
  const watch = new IntersectionObserver(list => { for (const e of list) seen[e.isIntersecting ? 'add' : 'delete'](e.target) })
  $$('main .eyes, footer .eyes').forEach(e => watch.observe(e))
  let frame = 0
  addEventListener('pointermove', e => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      for (const el of seen) {
        const r = el.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2
        const d = Math.hypot(x, y) || 1, reach = Math.min(1, d / 260)
        el.style.setProperty('--x', `${x / d * reach * 2.6}px`); el.style.setProperty('--y', `${y / d * reach * 1.7}px`)
      }
    })
  }, { passive: true })
}

// Menus close when you click elsewhere or press Escape.
const menus = $$('.drop, .burger')
addEventListener('click', e => { for (const m of menus) if (!m.contains(e.target)) m.open = false })
addEventListener('keydown', e => { if (e.key === 'Escape') for (const m of menus) if (m.open) { m.open = false; $('summary', m).focus() } })
const burger = $('.burger')
burger?.addEventListener('toggle', () => { document.body.style.overflow = burger.open ? 'hidden' : '' })
matchMedia('(min-width: 961px)').addEventListener('change', () => { if (burger) burger.open = false })

for (const b of $$('.copy')) b.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('code', b.parentElement).textContent); b.textContent = 'Copied' } catch { b.textContent = 'Select and copy' }
  await wait(1600); b.textContent = 'Copy'
})

// Home: the crew talks through two made-up tokens, one refused and one bought.
const stage = $('.stage')
if (stage) {
  const who = Object.fromEntries($$('.who', stage).map(w => [w.dataset.agent, w]))
  const script = [
    ['scout', 'NAPCAT has 64 holders after 5 minutes. Worth a look.'],
    ['analyst', '88 buys, 31 sells. People can get out. I would buy.'],
    ['risk', 'Top ten hold 18%. Small size, and I agree.'],
    ['trader', '<b>Bought NAPCAT.</b> Out at +80%, -25% or 60 minutes.'],
    ['scout', 'New one: ZED. 21 holders already.'],
    ['risk', '<b>Veto.</b> Wallets from the first 3 seconds hold 34%.'],
  ]
  const show = ([id, text]) => {
    for (const w of Object.values(who)) w.classList.remove('up')
    $('.say', who[id]).innerHTML = text
    who[id].classList.add('up')
  }
  show(script[0])
  if (!calm) {
    let visible = true
    new IntersectionObserver(([e]) => { visible = e.isIntersecting }).observe(stage)
    void (async () => { for (let i = 1; ; i++) { await wait(3400); while (!visible || document.hidden) await wait(500); show(script[i % script.length]) } })()
  }
}

/** Shows an outcome: colour, headline, text and whether the eyes are open. */
function outcome(box, tone, title, text, shut = false) {
  const changed = $('strong', box).textContent !== title
  box.className = `verdict ${tone}${shut ? ' shut' : ''}`
  $('strong', box).textContent = title; $('p', box).textContent = text
  if (changed && !calm) play($('.eyes', box), shut ? 'shake' : 'hop')
}
const val = (form, name) => Number(form.elements[name].value)
const out = (form, name, text, bad = false) => { const i = form.elements[name]; $('output', i.parentElement).textContent = text; i.setAttribute('aria-valuetext', text); i.parentElement.classList.toggle('bad', bad) }
function demo(id, run) { const form = $(id); if (!form) return; const box = $('.verdict', form.parentElement); const go = () => run(form, box); form.addEventListener('input', go); go() }

// The same limits as src/checks.ts. Change both together.
demo('#checks', (f, box) => {
  const pct = n => `${n}%`, v = n => val(f, n)
  const rows = [
    ['tax', v('tax') <= 3, pct(v('tax')), `Creator tax is ${pct(v('tax'))}.`],
    ['creator', v('creator') <= 10, pct(v('creator')), `Creator holds ${pct(v('creator'))} of supply.`],
    ['whale', v('whale') <= 8, pct(v('whale')), `Largest other holder has ${pct(v('whale'))}.`],
    ['topten', v('topten') <= 35, pct(v('topten')), `Top ten hold ${pct(v('topten'))}.`],
    ['early', v('early') <= 20, pct(v('early')), `Wallets from the first 3 seconds hold ${pct(v('early'))}.`],
    ['sells', v('sells') >= 3, String(v('sells')), v('sells') === 1 ? '1 sell has gone through.' : `${v('sells')} sells have gone through.`],
    ['launches', v('launches') <= 3, String(v('launches')), `Creator launched ${v('launches')} token${v('launches') === 1 ? '' : 's'} in the past week.`],
  ]
  for (const [name, ok, text] of rows) out(f, name, text, !ok)
  const bad = rows.filter(r => !r[1])
  if (bad.length) outcome(box, 'risk', 'Veto.', bad.length > 2 ? `${bad[0][3]} ${bad[1][3]} And ${bad.length - 2} more.` : bad.map(r => r[3]).join(' '), true)
  else outcome(box, 'trader', 'All seven pass.', 'Now the agents may discuss it. Passing here is not a buy.')
})

// Analyst and Risk both have to say yes, at 60 or higher.
demo('#vote', (f, box) => {
  const a = val(f, 'analyst'), r = val(f, 'risk'), ay = f.elements.analystYes.checked, ry = f.elements.riskYes.checked
  out(f, 'analyst', `${a}% sure`); out(f, 'risk', `${r}% sure`)
  if (ay && ry && a >= 60 && r >= 60) outcome(box, 'trader', 'Trader may buy.', 'Both said yes at 60% or higher. The limits still get checked before any money moves.')
  else outcome(box, 'idle', 'Trader passes.', !ay || !ry ? `${!ay && !ry ? 'Analyst and Risk' : !ay ? 'Analyst' : 'Risk'} would not buy. One no is enough.` : `${a < 60 && r < 60 ? 'Neither is' : a < 60 ? 'Analyst is not' : 'Risk is not'} sure enough.`, true)
})

// The same exit order as the app: profit, then loss, then time.
demo('#exits', (f, box) => {
  const p = val(f, 'price'), m = val(f, 'time')
  out(f, 'price', `${p > 0 ? '+' : ''}${p}%`); out(f, 'time', `${m} min`)
  if (p >= 80) outcome(box, 'trader', 'Sell.', 'Take profit at +80%.')
  else if (p <= -25) outcome(box, 'risk', 'Sell.', 'Stop loss at -25%. In a fast fall the real sale can land lower.', true)
  else if (m >= 60) outcome(box, 'analyst', 'Sell.', 'Held for 60 minutes. Time is up, whatever the price.')
  else outcome(box, 'idle', 'Keep holding.', 'No exit rule has been reached yet.')
})

// Fees both ways: Pons 1% plus creator tax, and 1% for the full Blinks fee. Price impact is left out.
demo('#costs', (f, box) => {
  const tax = val(f, 'tax'), keep = (1 - (1 + tax) / 100) * .99
  out(f, 'tax', `${tax}%`)
  outcome(box, 'analyst', `+${((1 / keep ** 2 - 1) * 100).toFixed(1)}% to break even`, 'How far the price must rise before a pretend trade stops losing money, before price impact.')
})

// The fee for a $BLINKS holder. The numbers come from src/fee.ts through the page.
demo('#holder', (f, box) => {
  const { bps, tiers } = JSON.parse(f.dataset.fee), held = val(f, 'held'), size = val(f, 'size')
  const off = tiers.reduce((best, t) => held >= t.hold ? t.off : best, 0), next = tiers.find(t => held < t.hold), pay = bps * (100 - off) / 100
  const eth = n => `${+n.toFixed(6)} ETH`
  out(f, 'held', held.toLocaleString('en-US')); out(f, 'size', `${size} ETH`)
  outcome(box, ['idle', 'scout', 'analyst', 'trader'][tiers.filter(t => held >= t.hold).length], `${pay / 100}% fee.`,
    `${eth(size * pay / 10_000)} on this trade${off ? ` instead of ${eth(size * bps / 10_000)}` : ''}. ${next ? `${(next.hold - held).toLocaleString('en-US')} more $BLINKS for ${next.off}% off.` : 'This is the lowest fee.'}`)
})

/** A row of buttons where each one shows its own outcome. The first is chosen at the start. */
function choices(id, text) {
  const picker = $(id)
  if (!picker) return
  const buttons = $$('button', picker)
  const choose = b => { for (const x of buttons) x.setAttribute('aria-pressed', x === b); outcome($('.verdict', picker), ...text[b.value]) }
  for (const b of buttons) b.addEventListener('click', () => choose(b))
  choose(buttons[0])
}

// Models: where the thinking happens.
choices('#model-demo', {
  none: ['trader', 'No model is used.', 'Built-in rules write every opinion. They are free, simple and need no key.'],
  openrouter: ['scout', 'OpenRouter sees the token facts.', 'Pick from many models and pay with your own key. OpenRouter and the model provider process each request.'],
  phala: ['analyst', 'Phala runs it on secure hardware.', 'Private inference with your own key. Blinks does not verify the hardware receipts yet, so you are trusting Phala.'],
  local: ['trader', 'The thinking stays on your computer.', 'Use Ollama, LM Studio or any OpenAI-compatible server. The default address is 127.0.0.1:11434.'],
})

// MCP: what another AI app can find out, and the one thing it cannot do.
choices('#ask-demo', {
  new: ['scout', 'Three new launches.', 'NAPCAT leads with 64 holders after 9 minutes. ZED and ADOG each failed a safety check.'],
  check: ['analyst', 'ZED fails 1 of 7.', 'Wallets from the first 3 seconds hold 34% of supply. The limit is 20%.'],
  why: ['risk', 'Early wallets hold too much.', 'Risk vetoed ZED because wallets from the first 3 seconds hold 34%. No model was asked.'],
  day: ['trader', 'Up 0.017 pretend ETH.', 'They bought NAPCAT and WOBBLE. NAPCAT is up 34% and WOBBLE is down 14%.'],
  pause: ['idle', 'Buying is paused.', 'Tokens you already hold keep their exit rules. Press Resume in the Blinks app to start again.'],
  buy: ['risk', 'It cannot do that.', 'There is no tool for buying. Only your own agents can buy, inside the limits you set.', true],
})
