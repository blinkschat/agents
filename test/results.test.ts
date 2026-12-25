import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PaperState } from '../src/paper.ts'
import { DAYS, GOAL, results, side } from '../site/results.ts'

const state = (pnls: number[], held = 0): PaperState => ({
  cash: 1 + pnls.reduce((a, b) => a + b, 0) - (held ? 0.02 : 0), day: '', dayStartEquity: 1,
  positions: held ? [{ token: '0x1', symbol: 'A', tokens: 1, costEth: 0.02, openedAt: 0, valueEth: held }] : [],
  trades: pnls.map((pnlEth, i) => ({ at: i, side: 'sell', token: '0x1', symbol: 'A', tokens: 1, eth: 0.02 + pnlEth, pnlEth, reason: 'x' })),
})

test('results count losses and tokens still held', () => {
  const s = side(state([0.01, -0.005, 0], 0.008))
  assert.deepEqual([s.finished, s.wins, s.open], [3, 1, 1])
  assert.ok(Math.abs(s.total - (0.01 - 0.005 - 0.012)) < 1e-9)
})

test('the public test only ends at the goal on both sides or after the last day', () => {
  const full = state(Array(GOAL).fill(0.001)), short = state([0.5]), end = DAYS * 86_400_000
  assert.equal(results(full, short, 'm', 0, end - 1).status, 'running')
  assert.equal(results(full, full, 'm', 0, 1).status, 'done')
  assert.equal(results(short, short, 'm', 0, end).status, 'done')
})
