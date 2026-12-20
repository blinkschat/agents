import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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

  write(name: string, value: unknown) {
    const file = join(this.dir, name)
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 })
    renameSync(`${file}.tmp`, file)
  }
}
