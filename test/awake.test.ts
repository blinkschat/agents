import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SleepWatch, sleptText } from '../src/awake.ts'

test('a sleep is reported once, with what was held when it began', () => {
  const w = new SleepWatch(0), min = 60_000
  assert.equal(w.tick(2, 5_000), null)
  assert.equal(w.tick(2, 5_000 + 15 * min), null) // First short wake
  assert.equal(w.tick(1, 10_000 + 15 * min), null)
  assert.equal(w.tick(0, 10_000 + 35 * min), null) // Awake for good
  assert.equal(w.tick(0, 30_000 + 35 * min), null)
  assert.deepEqual(w.tick(0, 45_000 + 35 * min), { ms: 35 * min, held: 2 })
  assert.equal(w.tick(0, 50_000 + 35 * min), null)
})

test('a slow moment is not a sleep', () => {
  const w = new SleepWatch(0)
  for (const t of [5_000, 50_000, 100_000, 155_000]) assert.equal(w.tick(1, t), null)
})

test('the message says how long and what was at stake', () => {
  assert.match(sleptText({ ms: 38 * 60_000, held: 1 }), /38 minutes\. Nobody was watching the token you held/)
  assert.match(sleptText({ ms: 61 * 60_000, held: 3 }), /1 hour 1 minute\. Nobody was watching the 3 tokens/)
  assert.match(sleptText({ ms: 120 * 60_000, held: 0 }), /2 hours\. We held nothing/)
})
