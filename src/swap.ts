import { encodeAbiParameters, encodeFunctionData, encodePacked, keccak256, parseAbi, zeroAddress } from 'viem'
import { feeOf } from './fee.ts'

type Hex = `0x${string}`
export const ROUTER = '0x8876789976dEcBfCbBbe364623C63652db8C0904'
export const QUOTER = '0xe202BB8dd524eE9C5E679e5B5809f7A373a982Ef'
export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3'

export const quoterAbi = parseAbi([
  'struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }',
  'struct Params { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }',
  'function quoteExactInputSingle(Params params) returns (uint256 amountOut, uint256 gasEstimate)',
])
export const erc20Abi = parseAbi(['function balanceOf(address) view returns (uint256)', 'function allowance(address, address) view returns (uint256)', 'function approve(address, uint256) returns (bool)'])
export const permit2Abi = parseAbi(['function allowance(address, address, address) view returns (uint160 amount, uint48 expiration, uint48 nonce)', 'function approve(address token, address spender, uint160 amount, uint48 expiration)'])
const routerAbi = parseAbi(['function execute(bytes commands, bytes[] inputs, uint256 deadline) payable'])

/** Every Pons v3 pool paired with ETH has this shape. */
export const poolKey = (token: Hex, hook: Hex) => ({ currency0: zeroAddress as Hex, currency1: token, fee: 0, tickSpacing: 200, hooks: hook })

const KEY = { type: 'tuple', components: [{ name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' }, { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' }] } as const
export const poolIdOf = (token: Hex, hook: Hex) => keccak256(encodeAbiParameters([KEY], [poolKey(token, hook)]))

const bytes = (n: number[]) => encodePacked(n.map(() => 'uint8'), n)
const TRANSFER = 0x05, V4_SWAP = 0x10, SWAP_EXACT_IN_SINGLE = 0x06, SETTLE_ALL = 0x0c, TAKE_ALL = 0x0f, TAKE_PORTION = 0x10

/**
 * One exact-input swap through the Uniswap Universal Router. Reverts if it would return less than minOut.
 * The fee is always ETH: a buy sends it before swapping the rest, and a sell takes it from the ETH received,
 * so minOut is what the trader gets after the fee.
 */
export function encodeSwap(token: Hex, hook: Hex, buy: boolean, amount: bigint, minOut: bigint, deadline: bigint, fee: { bps: number; wallet: Hex | '' } = { bps: 0, wallet: '' }): Hex {
  const to3 = [{ type: 'address' }, { type: 'address' }, { type: 'uint256' }] as const
  const cut = fee.wallet && fee.bps > 0 ? fee.wallet : null
  const paid = buy && cut ? feeOf(amount, fee.bps) : 0n
  const amountIn = amount - paid
  const swap = encodeAbiParameters([{ type: 'tuple', components: [
    { ...KEY, name: 'poolKey' }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' },
    { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' },
  ] }], [{ poolKey: poolKey(token, hook), zeroForOne: buy, amountIn, amountOutMinimum: minOut, hookData: '0x' }])
  const pair = [{ type: 'address' }, { type: 'uint256' }] as const
  const [from, to]: Hex[] = buy ? [zeroAddress, token] : [token, zeroAddress]
  const steps: [number, Hex][] = [[SWAP_EXACT_IN_SINGLE, swap], [SETTLE_ALL, encodeAbiParameters(pair, [from, amountIn])]]
  if (!buy && cut) steps.push([TAKE_PORTION, encodeAbiParameters(to3, [zeroAddress, cut, BigInt(fee.bps)])])
  steps.push([TAKE_ALL, encodeAbiParameters(pair, [to, minOut])])
  const input = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [bytes(steps.map(s => s[0])), steps.map(s => s[1])])
  const run: [number, Hex][] = [[V4_SWAP, input]]
  if (paid > 0n && cut) run.unshift([TRANSFER, encodeAbiParameters(to3, [zeroAddress, cut, paid])])
  return encodeFunctionData({ abi: routerAbi, functionName: 'execute', args: [bytes(run.map(r => r[0])), run.map(r => r[1]), deadline] })
}
