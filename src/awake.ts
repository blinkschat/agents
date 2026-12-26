import { spawn, type ChildProcess } from 'node:child_process'

export const AWAKE_TICK_MS = 5_000
/** A pause this long means the computer slept. Ordinary work never blocks the app for a minute. */
const GAP_MS = 60_000
/** Sleeping computers wake for a few seconds now and then. Wait this long before calling the sleep over. */
const SETTLE_MS = 30_000

/** Notices when the computer slept, by watching for missing time. */
export class SleepWatch {
  private last: number
  private slept = 0
  private woke = 0
  private held = 0
  constructor(now = Date.now()) { this.last = now }

  /** Call every few seconds. Returns the finished sleep once, after the computer has stayed awake for a while. */
  tick(held: number, now = Date.now()): { ms: number; held: number } | null {
    const gap = now - this.last
    this.last = now
    if (gap >= GAP_MS) {
      if (!this.slept) this.held = held // What was held before anything could be sold
      this.slept += gap
      this.woke = now
      return null
    }
    if (!this.slept || now - this.woke < SETTLE_MS) return null
    const done = { ms: this.slept, held: this.held }
    this.slept = 0
    return done
  }
}

export function sleptText({ ms, held }: { ms: number; held: number }) {
  const min = Math.max(1, Math.round(ms / 60_000)), h = Math.floor(min / 60), m = min % 60
  const span = [h && `${h} hour${h === 1 ? '' : 's'}`, m && `${m} minute${m === 1 ? '' : 's'}`].filter(Boolean).join(' ')
  return `This computer was asleep for about ${span}. ${held ? `Nobody was watching the ${held === 1 ? 'token' : `${held} tokens`} you held. Keep it plugged in with the lid open.` : 'We held nothing, but we missed any launches in that time.'}`
}

/** Stops a Mac from sleeping by itself while tokens are held. Closing the lid still puts it to sleep. */
export class KeepAwake {
  private child: ChildProcess | undefined
  private failed = false

  set(on: boolean) {
    if (!on) { this.child?.kill(); this.child = undefined; return }
    if (this.child || this.failed || process.platform !== 'darwin') return
    // -w ends it with Blinks, even if Blinks crashes.
    const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
    child.on('error', () => { this.failed = true; this.child = undefined })
    child.on('exit', () => { if (this.child === child) this.child = undefined })
    child.unref()
    this.child = child
  }
}
