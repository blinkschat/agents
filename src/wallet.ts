import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import type { Store } from './store.ts'

interface Sealed { version: 1; address: string; salt: string; iv: string; tag: string; data: string }
const FILE = 'wallet.json'
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }
export const MIN_PASSPHRASE = 12

const derive = (pass: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(pass.normalize('NFKC'), salt, 32, COST, (e, k) => e ? no(e) : ok(k)))

/**
 * A wallet made for Blinks only. The key is encrypted on disk with your passphrase
 * and held in memory only while unlocked. There is no import, so your main wallet never ends up here.
 */
export class Wallet {
  account: PrivateKeyAccount | null = null
  private store: Store
  constructor(store: Store) { this.store = store }

  get address() { return this.store.read<Sealed>(FILE)?.address ?? '' }

  async create(passphrase: string) {
    if (this.store.exists(FILE)) throw new Error('A wallet already exists')
    if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters`)
    const key = generatePrivateKey()
    const account = privateKeyToAccount(key)
    const salt = randomBytes(32), iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', await derive(passphrase, salt), iv)
    cipher.setAAD(Buffer.from(account.address))
    const data = Buffer.concat([cipher.update(key.slice(2), 'hex'), cipher.final()])
    if (this.store.exists(FILE)) throw new Error('A wallet already exists')
    this.store.write(FILE, { version: 1, address: account.address, salt: salt.toString('hex'), iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), data: data.toString('hex') } satisfies Sealed, true)
    this.account = account
  }

  private async open(passphrase: string): Promise<`0x${string}`> {
    const w = this.store.read<Sealed>(FILE)
    if (!w) throw new Error('Create a wallet first')
    const d = createDecipheriv('aes-256-gcm', await derive(passphrase, Buffer.from(w.salt, 'hex')), Buffer.from(w.iv, 'hex'))
    d.setAAD(Buffer.from(w.address))
    d.setAuthTag(Buffer.from(w.tag, 'hex'))
    try { return `0x${Buffer.concat([d.update(Buffer.from(w.data, 'hex')), d.final()]).toString('hex')}` } catch { throw new Error('Wrong passphrase') }
  }

  async unlock(passphrase: string) {
    const account = privateKeyToAccount(await this.open(passphrase))
    if (account.address !== this.address) throw new Error('Wallet file does not match its address')
    this.account = account
  }

  lock() { this.account = null }
  reveal(passphrase: string) { return this.open(passphrase) }
}
