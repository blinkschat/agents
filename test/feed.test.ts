import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Chain, RawLaunch } from '../src/chain.ts'
import { Feed } from '../src/feed.ts'

const A = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`
const HEAD = 10_000_000n

/** A chain with one launch made a day ago, well before the two hour backfill. */
function oldLaunchChain() {
  const old: RawLaunch = { token: A(77), deployer: A(78), block: HEAD - 700_000n, startTick: 202000 }
  const asked: string[] = []
  const chain = {
    blockNumber: async () => HEAD,
    launches: async () => [],
    launchOf: async (token: string, from: bigint, to: bigint) => {
      asked.push(token)
      return token === old.token && old.block >= from && old.block <= to ? old : undefined
    },
    launchesBy: async () => 1,
    blockTime: async () => Date.now() - 24 * 60 * 60_000,
    describe: async () => ({ hook: A(79), poolId: '0x' + '1'.repeat(64), name: 'Old', symbol: 'OLD', creatorTaxBps: 0, hookFeeBps: 100, tick: 195000, liquidity: 4e22 }),
    pools: async (ids: string[]) => new Map(ids.map(id => [id, { tick: 194000, liquidity: 4e22 }])),
    transfersOf: async () => new Map(),
    transfers: async () => [],
  }
  return { chain: chain as unknown as Chain, old, asked }
}

test('a held token from before the backfill is found and priced after a restart', async () => {
  const { chain, old } = oldLaunchChain()
  const feed = new Feed(chain)
  await feed.sync(new Set([old.token]))
  const l = feed.launches.get(old.token)
  assert.ok(l, 'launch loaded')
  assert.equal(l.tick, 194000)
  assert.ok(Date.now() - l.updatedAt < 5_000, 'price is fresh')
})

test('a held token that cannot be found is not looked up on every pass', async () => {
  const { chain, asked } = oldLaunchChain()
  const feed = new Feed(chain)
  for (let i = 0; i < 3; i++) await feed.sync(new Set([A(99)]))
  assert.equal(asked.length, 1)
})
