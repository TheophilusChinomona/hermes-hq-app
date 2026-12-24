import type { AuthenticatedFetch } from './remoteTransport'

const lists = /^\/api\/(?:sessions(?:\/[^/?]+\/messages)?|profiles\/(?:sessions\/sidebar|projects\/tree))(?:\?|$)/
const maxBytes = 6 * 1024 * 1024
const maxRows = 60

/** Unchanged session lists come back as 304, so nothing is sent again. The tag covers the exact reply. */
export class Revalidation {
  private rows = new Map<string, { tag: string; text: string }>()
  private bytes = 0
  /** The kept reply. Parse `text` for each caller, so nobody can change what is stored. */
  kept(route: string) {
    const row = this.rows.get(route)
    if (row) {
      this.rows.delete(route)
      this.rows.set(route, row)
    }
    return row
  }
  save(route: string, tag: string | null, value: unknown) {
    this.forget(route)
    if (!tag || tag.length > 256 || !/^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(tag)) return
    if (Buffer.isBuffer(value)) return
    const text = JSON.stringify(value)
    if (text.length > maxBytes / 2) return
    this.rows.set(route, { tag, text })
    this.bytes += text.length
    for (const oldest of this.rows.keys()) {
      if (this.bytes <= maxBytes && this.rows.size <= maxRows) break
      this.forget(oldest)
    }
  }
  forget(route: string) {
    this.bytes -= this.rows.get(route)?.text.length ?? 0
    this.rows.delete(route)
  }
  clear() {
    this.rows.clear()
    this.bytes = 0
  }
}

// One store per connection. It goes away with the window that owns the connection.
const stores = new WeakMap<AuthenticatedFetch, Revalidation>()
export function revalidation(remote: AuthenticatedFetch, route: string) {
  if (!lists.test(route)) return
  let store = stores.get(remote)
  if (!store) stores.set(remote, (store = new Revalidation()))
  return store
}
