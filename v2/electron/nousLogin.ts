import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Whether a Nous sign-in borrows the login the default browser remembers. HQ for iPhone keeps the same four states.
 * shared: the default browser. once: after signing out of a gateway, until a Nous sign-in finishes.
 * choose: after Use Another Nous Account, and `always` once that sign-in finishes, because the browser would
 * return to its own account again.
 */
type Mode = 'shared' | 'once' | 'choose' | 'always'
const modes: Mode[] = ['once', 'choose', 'always']

export class NousLogin {
  private mode?: Mode
  constructor(private path: string) {}
  private read() {
    if (this.mode) return this.mode
    let saved = ''
    try {
      saved = readFileSync(this.path, 'utf8').trim()
    } catch {
      // Nothing saved is the ordinary case.
    }
    return (this.mode = modes.find((mode) => mode === saved) ?? 'shared')
  }
  private save(mode: Mode) {
    if (this.read() === mode) return
    this.mode = mode
    try {
      if (mode === 'shared') return rmSync(this.path, { force: true })
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
      writeFileSync(this.path + '.tmp', mode, { mode: 0o600 })
      renameSync(this.path + '.tmp', this.path)
    } catch {
      // The choice still holds until HQ quits.
    }
  }
  get separate() {
    return this.read() !== 'shared'
  }
  /** Use Another Nous Account, or back to the default browser. */
  choose(separate: boolean) {
    if (!separate) this.save('shared')
    else if (this.read() !== 'always') this.save('choose')
  }
  signedOut() {
    if (this.read() === 'shared') this.save('once')
  }
  finished() {
    const mode = this.read()
    if (mode === 'once') this.save('shared')
    else if (mode === 'choose') this.save('always')
  }
}

/** Only a Nous sign-in uses the saved choice. Other providers keep the default browser. */
export const isNousAuthorization = (url: string) => {
  const parsed = URL.parse(url)
  return (
    !!parsed?.pathname.endsWith('/auth/native/authorize') && parsed.searchParams.get('provider') === 'nous'
  )
}
