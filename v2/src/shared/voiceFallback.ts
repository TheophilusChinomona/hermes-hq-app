/** Which gateways' voices failed lately, by gateway and Bot, and whether the person was told. This run only. */
export class VoiceFallback {
  /** A failing gateway voice is skipped this long, then asked again. */
  static lifetime = 30 * 60_000
  private failedAt = new Map<string, number>()
  private told = new Set<string>()
  remember(key: string, now = Date.now()) {
    this.failedAt.set(key, now)
  }
  failing(key: string, now = Date.now()) {
    const at = this.failedAt.get(key)
    if (at === undefined) return false
    if (now - at < VoiceFallback.lifetime) return true
    this.failedAt.delete(key)
    return false
  }
  /** True the first time a gateway and Bot's notice is shown. */
  claimNotice(key: string) {
    if (this.told.has(key)) return false
    this.told.add(key)
    return true
  }
  /** The voice settings were saved: the next reply asks the gateway again. */
  forget() {
    this.failedAt.clear()
  }
}
