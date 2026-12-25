import { browserURL } from './browser'
import { handedPath } from './folderPath'
import { linkedPath } from './messages'

// What the menu on a link or a path in a message can act on. Chat text is
// untrusted: only web addresses and absolute or home paths ever qualify.
export type LinkTarget = { kind: 'web'; value: string } | { kind: 'file'; value: string }

export function linkTarget(raw: string | null | undefined): LinkTarget | undefined {
  if (!raw || raw.length > 8192) return
  if (/^https?:\/\//i.test(raw)) {
    return browserURL(raw) ? { kind: 'web', value: raw } : undefined
  }
  try {
    const value = linkedPath(raw)
    if (handedPath(value) && !/[\x00-\x1f\x7f]/.test(value)) return { kind: 'file', value }
  } catch {
    // A malformed escape is not a path.
  }
}
