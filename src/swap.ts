import { encodeAbiParameters, encodeFunctionData, encodePacked, keccak256, parseAbi, zeroAddress } from 'viem'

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

const V4_SWAP = 0x10, SWAP_EXACT_IN_SINGLE = 0x06, SETTLE_ALL = 0x0c, TAKE_ALL = 0x0f

/** One exact-input swap through the Uniswap Universal Router. Reverts if it would return less than minOut. */
export function encodeSwap(token: Hex, hook: Hex, buy: boolean, amountIn: bigint, minOut: bigint, deadline: bigint): Hex {
  const swap = encodeAbiParameters([{ type: 'tuple', components: [
    { ...KEY, name: 'poolKey' }, { name: 'zeroForOne', type: 'bool' }, { name: 'amountIn', type: 'uint128' },
    { name: 'amountOutMinimum', type: 'uint128' }, { name: 'hookData', type: 'bytes' },
  ] }], [{ poolKey: poolKey(token, hook), zeroForOne: buy, amountIn, amountOutMinimum: minOut, hookData: '0x' }])
  const pair = [{ type: 'address' }, { type: 'uint256' }] as const
  const [from, to]: Hex[] = buy ? [zeroAddress, token] : [token, zeroAddress]
  const input = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], [
    encodePacked(['uint8', 'uint8', 'uint8'], [SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL]),
    [swap, encodeAbiParameters(pair, [from, amountIn]), encodeAbiParameters(pair, [to, minOut])],
  ])
  return encodeFunctionData({ abi: routerAbi, functionName: 'execute', args: [encodePacked(['uint8'], [V4_SWAP]), [input], deadline] })
}
