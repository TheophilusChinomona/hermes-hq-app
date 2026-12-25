/** The iPhone app's rules for "is using its browser" and "is using its screen": one notice per Bot in 30 seconds. */
export const noticeCooldown = 30_000
/** A notice left alone leaves after this long. */
export const noticeTime = 8000
export type PresenceKind = 'browser' | 'screen' | 'browserAsk'

export class PresenceGate {
  private last = new Map<string, number>()
  /** Undefined: say nothing. */
  decide(
    {
      profile,
      tool,
      on,
      chatShown,
      screenOpen,
      watching,
    }: {
      profile: string
      tool: string
      on: boolean
      /** Its own chat is on screen, which already shows the browser. */
      chatShown: boolean
      screenOpen: boolean
      watching: boolean
    },
    now = Date.now(),
  ): 'browser' | 'screen' | undefined {
    const browser = tool.startsWith('browser_')
    if (!on || !(browser || tool.startsWith('computer_use')) || (browser && chatShown) || screenOpen) return
    const before = this.last.get(profile)
    if (before !== undefined && now - before < noticeCooldown) return
    this.last.set(profile, now)
    while (this.last.size > 500) this.last.delete(this.last.keys().next().value!)
    if (browser && watching) return
    return browser ? 'browser' : 'screen'
  }
  reset() {
    this.last.clear()
  }
}
