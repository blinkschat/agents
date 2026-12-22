import { createPublicClient, fallback, http, parseAbi, parseAbiItem, zeroAddress } from 'viem'

/** Addresses from docs.ponsfamily.com/v3/contracts and the Uniswap v4 deployment on chain 4663. */
export const CHAIN_ID = 4663
export const PONS_FACTORY = '0x134216dE473810945cD63d6c874e7a5c42E64ced'
export const POOL_MANAGER = '0x8366a39CC670B4001A1121B8F6A443A643e40951'
const STATE_VIEW = '0xF3334192D15450CdD385c8B70e03f9A6bD9E673b'
export const INFRA = [
  POOL_MANAGER,
  zeroAddress,
  '0x000000000000000000000000000000000000dEaD',
  '0xa147624fD91Da5586ED01506ddF598888e7a4631', // launch locker
  '0x18CDfF81E5Ae2a3ea6833F4B67450C6fDCe6E980', // buyback vault
  '0xF4448C66031F84937C3393a046e003fC96fAC03e', // graduation executor
]

const launched = parseAbiItem('event TokenLaunchedInstant(address indexed token, address indexed deployer, address indexed pairToken, uint256 launchConfigId, uint256 positionId, int24 startTick)')
const registered = parseAbiItem('event PoolRegistered(bytes32 indexed poolId, address memecoin, address quoteToken, address creator)')
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')
const factoryAbi = parseAbi(['function hookOf(address) view returns (address)'])
const hookAbi = parseAbi(['function launches(bytes32) view returns (bool, bool, address, address, address, address, uint16 creatorTaxBps, uint16, uint16, uint16 hookFeeBps, uint16, bool, uint64)'])
const viewAbi = parseAbi(['function getSlot0(bytes32) view returns (uint160, int24, uint24, uint24)', 'function getLiquidity(bytes32) view returns (uint128)'])
const tokenAbi = parseAbi(['function name() view returns (string)', 'function symbol() view returns (string)'])

type Hex = `0x${string}`
export interface RawLaunch { token: Hex; deployer: Hex; block: bigint; startTick: number }
export interface TransferLog { from: Hex; to: Hex; value: bigint; block: bigint }

/** The shared Blinks RPC first, then the public one if it is busy or down. */
const DEFAULT_RPCS = ['https://rpc.blinks.chat', 'https://rpc.mainnet.chain.robinhood.com']
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11'

export class Chain {
  client
  constructor(url = process.env.BLINKS_RPC_URL) {
    const to = (u: string) => http(u, { timeout: 15_000, retryCount: 1, batch: { batchSize: 20, wait: 10 } })
    this.client = createPublicClient({ transport: url ? to(url) : fallback(DEFAULT_RPCS.map(to), { retryCount: 1 }) })
  }

  async assertChain() {
    const id = await this.client.getChainId()
    if (id !== CHAIN_ID) throw new Error(`RPC is on chain ${id}, expected Robinhood Chain (${CHAIN_ID})`)
  }

  blockNumber() { return this.client.getBlockNumber({ cacheTime: 0 }) }

  async blockTime(block: bigint) {
    return Number((await this.client.getBlock({ blockNumber: block })).timestamp) * 1000
  }

  /** ETH-paired Pons v3 launches. Launches priced in other assets are skipped in this version. */
  async launches(fromBlock: bigint, toBlock: bigint): Promise<RawLaunch[]> {
    const logs = await this.client.getLogs({ address: PONS_FACTORY, event: launched, args: { pairToken: zeroAddress }, fromBlock, toBlock, strict: true })
    return logs.map(l => ({ token: l.args.token, deployer: l.args.deployer, block: l.blockNumber, startTick: l.args.startTick }))
  }

  /** The launch of one token, if it happened in this block range. */
  async launchOf(token: Hex, fromBlock: bigint, toBlock: bigint): Promise<RawLaunch | undefined> {
    const logs = await this.client.getLogs({ address: PONS_FACTORY, event: launched, args: { token, pairToken: zeroAddress }, fromBlock, toBlock, strict: true })
    const l = logs[0]
    return l && { token: l.args.token, deployer: l.args.deployer, block: l.blockNumber, startTick: l.args.startTick }
  }

  async launchesBy(deployer: Hex, fromBlock: bigint, toBlock: bigint) {
    return (await this.client.getLogs({ address: PONS_FACTORY, event: launched, args: { deployer }, fromBlock, toBlock })).length
  }

  async describe(raw: RawLaunch) {
    const c = this.client
    const hook = await c.readContract({ address: PONS_FACTORY, abi: factoryAbi, functionName: 'hookOf', args: [raw.token] })
    const regs = await c.getLogs({ address: hook, event: registered, fromBlock: raw.block, toBlock: raw.block, strict: true })
    const reg = regs.find(r => r.args.memecoin.toLowerCase() === raw.token.toLowerCase())
    if (!reg) throw new Error('pool registration not found')
    const poolId = reg.args.poolId
    const [record, name, symbol, pool] = await Promise.all([
      c.readContract({ address: hook, abi: hookAbi, functionName: 'launches', args: [poolId] }),
      c.readContract({ address: raw.token, abi: tokenAbi, functionName: 'name' }),
      c.readContract({ address: raw.token, abi: tokenAbi, functionName: 'symbol' }),
      this.pool(poolId),
    ])
    return { hook, poolId, name, symbol, creatorTaxBps: record[6], hookFeeBps: record[9], ...pool }
  }

  async pool(poolId: Hex) {
    const [slot0, liquidity] = await Promise.all([
      this.client.readContract({ address: STATE_VIEW, abi: viewAbi, functionName: 'getSlot0', args: [poolId] }),
      this.client.readContract({ address: STATE_VIEW, abi: viewAbi, functionName: 'getLiquidity', args: [poolId] }),
    ])
    return { tick: slot0[1], liquidity: Number(liquidity) }
  }

  /** Price and liquidity for many pools in one call. A pool that fails is left out. */
  async pools(ids: Hex[]) {
    const out = new Map<Hex, { tick: number; liquidity: number }>()
    if (!ids.length) return out
    const res = await this.client.multicall({
      multicallAddress: MULTICALL, batchSize: 0, allowFailure: true,
      contracts: ids.flatMap(id => [
        { address: STATE_VIEW, abi: viewAbi, functionName: 'getSlot0', args: [id] } as const,
        { address: STATE_VIEW, abi: viewAbi, functionName: 'getLiquidity', args: [id] } as const,
      ]),
    })
    ids.forEach((id, i) => {
      const slot = res[i * 2], liq = res[i * 2 + 1]
      if (slot.status === 'success' && liq.status === 'success') out.set(id, { tick: (slot.result as readonly [bigint, number, number, number])[1], liquidity: Number(liq.result) })
    })
    return out
  }

  /** Transfers of many tokens in one call, grouped by lowercase token address. */
  async transfersOf(tokens: Hex[], fromBlock: bigint, toBlock: bigint) {
    const out = new Map<string, TransferLog[]>()
    if (!tokens.length || toBlock < fromBlock) return out
    const logs = await this.client.getLogs({ address: tokens, event: transfer, fromBlock, toBlock, strict: true })
    for (const l of logs) {
      const key = l.address.toLowerCase(), list = out.get(key) ?? []
      list.push({ from: l.args.from, to: l.args.to, value: l.args.value, block: l.blockNumber })
      out.set(key, list)
    }
    return out
  }

  async transfers(token: Hex, fromBlock: bigint, toBlock: bigint): Promise<TransferLog[]> {
    const logs = await this.client.getLogs({ address: token, event: transfer, fromBlock, toBlock, strict: true })
    return logs.map(l => ({ from: l.args.from, to: l.args.to, value: l.args.value, block: l.blockNumber }))
  }
}
