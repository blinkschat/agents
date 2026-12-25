/**
 * The public test on /results: one copy of Blinks on the built-in rules and one on an AI model, both with pretend money.
 * Reads both data folders and writes site/results.json, which the website build turns into the page.
 *   node site/results.ts <rules data folder> <ai data folder> <start time, such as 2026-12-25T12:00Z>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { START_ETH, type PaperState } from '../src/paper.ts'

/** The test ends when both sides have this many finished trades, or after this many days. Fixed before it started. */
export const GOAL = 30, DAYS = 14
export interface Side { finished: number; wins: number; open: number; total: number; trades: { at: number; symbol: string; pnl: number; reason: string }[] }
export interface Results { status: 'waiting' | 'running' | 'done'; started?: number; updated?: number; model?: string; rules?: Side; ai?: Side }

/** Profit is after fees and counts tokens still held at what they would sell for. */
export function side(p: PaperState): Side {
  const trades = p.trades.filter(t => t.side === 'sell').map(t => ({ at: t.at, symbol: t.symbol, pnl: t.pnlEth ?? 0, reason: t.reason }))
  return { finished: trades.length, wins: trades.filter(t => t.pnl > 0).length, open: p.positions.length, total: p.cash + p.positions.reduce((a, x) => a + x.valueEth, 0) - START_ETH, trades }
}

export function results(rules: PaperState, ai: PaperState, model: string, started: number, now = Date.now()): Results {
  const r = side(rules), a = side(ai)
  const done = (r.finished >= GOAL && a.finished >= GOAL) || now >= started + DAYS * 86_400_000
  return { status: done ? 'done' : 'running', started, updated: now, model, rules: r, ai: a }
}

if (import.meta.main) {
  const [rulesDir, aiDir, start] = process.argv.slice(2), started = Date.parse(start ?? '')
  if (!rulesDir || !aiDir || !Number.isFinite(started)) throw new Error('Usage: node site/results.ts <rules data folder> <ai data folder> <start time>')
  const read = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
  const config = read(aiDir, 'config.json')
  if (config.provider === 'none') throw new Error('The AI copy is not using a model')
  const out = results(read(rulesDir, 'state.json').paper, read(aiDir, 'state.json').paper, String(config.model), started)
  // Early numbers mean little, so only the counts are published until the test ends.
  const early = (s: Side): Side => ({ ...s, wins: 0, total: 0, trades: [] })
  const shown = out.status === 'done' ? out : { ...out, rules: early(out.rules!), ai: early(out.ai!) }
  writeFileSync(fileURLToPath(new URL('results.json', import.meta.url)), JSON.stringify(shown, null, 2) + '\n')
  for (const [name, s] of [['Rules', out.rules!], ['AI', out.ai!]] as const) console.log(`${name}: ${s.finished} finished, ${s.wins} wins, ${s.open} open, ${s.total >= 0 ? '+' : ''}${s.total.toFixed(4)} ETH`)
  console.log(`Status: ${out.status}`)
}
