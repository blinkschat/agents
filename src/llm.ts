import type { Config } from './types.ts'

export interface Opinion { message: string; verdict: 'trade' | 'pass'; confidence: number }

/** Pulls the JSON answer out of a model reply and refuses anything malformed. */
export function parseOpinion(text: string): Opinion {
  const body = text.replace(/<think>[\s\S]*?<\/think>/g, '')
  const start = body.indexOf('{'), end = body.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('The model did not return JSON')
  const o = JSON.parse(body.slice(start, end + 1)) as Record<string, unknown>
  if (typeof o.message !== 'string' || !o.message.trim()) throw new Error('The model returned no message')
  if (o.verdict !== 'trade' && o.verdict !== 'pass') throw new Error('The model returned an unknown verdict')
  const c = Number(o.confidence)
  return {
    message: o.message.replace(/\s*\u2014\s*/g, ', ').replace(/\s+/g, ' ').trim().slice(0, 600),
    verdict: o.verdict,
    confidence: Number.isFinite(c) ? Math.round(Math.min(100, Math.max(0, c))) : 0,
  }
}

export class Model {
  calls = 0
  tokens = 0
  day = ''

  usable(c: Config) { return c.provider !== 'none' && !!c.model && !!c.baseUrl && (c.provider === 'local' || !!c.apiKey) }

  private roll() {
    const today = new Date().toISOString().slice(0, 10)
    if (today !== this.day) { this.day = today; this.calls = 0; this.tokens = 0 }
  }

  left(c: Config) { this.roll(); return Math.max(0, c.maxCallsPerDay - this.calls) }

  async ask(c: Config, system: string, user: string, signal?: AbortSignal): Promise<Opinion> {
    if (!this.left(c)) throw new Error('Daily model call limit reached')
    this.calls++
    const timeout = AbortSignal.timeout(60_000)
    const res = await fetch(`${c.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}) },
      body: JSON.stringify({ model: c.model, temperature: 0.4, max_tokens: 2000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
    })
    if (!res.ok) throw new Error(`Model provider answered with HTTP ${res.status}`)
    const data = await res.json() as { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } }
    this.tokens += data.usage?.total_tokens ?? 0
    return parseOpinion(data.choices?.[0]?.message?.content ?? '')
  }
}
