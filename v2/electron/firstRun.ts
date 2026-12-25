import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The arrival is shown once, the first time HQ reaches a gateway on a new Mac. Someone who already used HQ
 * here never sees it, and a setup that takes several launches still ends with it.
 */
export class FirstRun {
  private file: string
  private waiting = false
  /** Call before the first window opens. Windows create the folders this looks for. */
  constructor(private root: string) {
    this.file = join(root, 'first-run')
    try {
      if (existsSync(this.file)) this.waiting = readFileSync(this.file, 'utf8').trim() === 'waiting'
      else {
        this.waiting = !['Partitions', 'Local Storage', 'gateways.bin'].some((name) =>
          existsSync(join(root, name)),
        )
        this.save(this.waiting ? 'waiting' : 'done')
      }
    } catch {
      this.waiting = false
    }
  }
  private save(state: string) {
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    writeFileSync(this.file, state, { mode: 0o600 })
  }
  /** True for one window only. */
  claim() {
    if (!this.waiting) return false
    this.waiting = false
    try {
      this.save('done')
    } catch {
      // It may show again after the next launch.
    }
    return true
  }
}
