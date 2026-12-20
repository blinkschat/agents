import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Small JSON files in ./data, readable only by you. */
export class Store {
  private dir: string
  constructor(dir: string) { this.dir = dir; mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700) }

  read<T>(name: string): T | undefined {
    const file = join(this.dir, name)
    if (!existsSync(file)) return undefined
    try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch {
      renameSync(file, `${file}.broken-${Date.now()}`)
      console.warn(`${name} was unreadable. It was kept as a .broken file and a new one was started.`)
      return undefined
    }
  }

  exists(name: string) { return existsSync(join(this.dir, name)) }

  /** With `sure`, waits until the data is really on disk. Used for the wallet and real trades. */
  write(name: string, value: unknown, sure = false) {
    const file = join(this.dir, name)
    const fd = openSync(`${file}.tmp`, 'w', 0o600)
    try { writeFileSync(fd, JSON.stringify(value)); if (sure) fsyncSync(fd) } finally { closeSync(fd) }
    renameSync(`${file}.tmp`, file)
  }
}
