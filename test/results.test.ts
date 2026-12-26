import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PaperState } from '../src/paper.ts'
import { headline, HOURS, results, side } from '../site/results.ts'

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

test('the public test ends on time, however many trades there were', () => {
  const many = state(Array(100).fill(0.001)), none = state([]), end = HOURS * 3_600_000
  assert.equal(results(many, many, 'm', 0, end - 1).status, 'running')
  assert.equal(results(none, none, 'm', 0, end).status, 'done')
})

test('a side that never traded is not called the winner', () => {
  const none = side(state([])), lost = side(state([-0.01])), won = side(state([0.01]))
  assert.equal(headline(lost, none), 'The AI never traded. The rules lost money.')
  assert.equal(headline(none, none), 'Neither copy traded.')
  assert.equal(headline(won, lost), 'The simple rules did better.')
  assert.equal(headline(lost, side(state([-0.005]))), 'AI did better, but both lost.')
})
