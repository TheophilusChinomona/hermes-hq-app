// The chat each fork made here came from, for a gateway that does not say.
// It stays on this Mac, in this gateway's own window storage.
const key = 'hq.clawForkParents'
const most = 200
export function forkParents(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, parent]) => typeof parent === 'string'))
  } catch {
    return {}
  }
}
export function rememberFork(sid: string, parent: string) {
  try {
    const { [sid]: _, ...rest } = forkParents()
    localStorage.setItem(
      key,
      JSON.stringify(Object.fromEntries([...Object.entries(rest), [sid, parent]].slice(-most))),
    )
  } catch {
    /* The row then only lacks where it came from. */
  }
}
