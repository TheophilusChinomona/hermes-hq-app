import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

/** A short stable stand-in for an id: the same id gives the same tag here, on iPhone and on the gateway's computer. */
export const logTag = (id?: string) => (id ? '#' + bytesToHex(sha256(utf8ToBytes(id))).slice(0, 6) : '#-')

const word = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|(?<![#\w])[A-Za-z0-9_]{8,}/gi
/** Every id-like word swapped for its tag. Plain words, model names and counts stay. */
export function tagIds(text: string) {
  return text.replace(word, (run) => {
    const digits = run.match(/\d/g)?.length ?? 0
    return run.includes('-') || (digits >= 3 && (/[a-z]/i.test(run) || run.length >= 14)) ? logTag(run) : run
  })
}
/** A path part that is an id or a name someone chose, rather than a fixed route word. */
function chosen(part: string) {
  if (part.length > 40 || part.includes('%') || (part.includes('.') && part.length > 12)) return true
  const digits = part.match(/\d/g)?.length ?? 0
  return (
    digits >= 3 ||
    (part.length >= 16 && (digits > 0 || part.includes('_'))) ||
    (part.length >= 8 && /[A-Z]/.test(part))
  )
}
// What comes after these is usually a name someone chose: a Bot, a skill, a server, a file.
const named =
  /^(?:profiles|skills|servers|sessions|jobs|files|env|custom-endpoints|projects|rooms|groups|boards|cards|tasks|agents|nodes|webhooks|presets|toolsets|folders|documents|memories|repos|artifacts)$/
const verbs =
  /^(?:active|catalog|content|count|create|default|export|groups|hub|import|install|list|order|reorder|search|stats|status|sync|toggle|usage)$/
/** `/api/sessions/#3fa9b2/messages`: ids and names as tags, and the query dropped. */
export const logPath = (path: string) =>
  path
    .split(/[?#]/)[0]
    .split('/')
    .map((part, i, all) => {
      if (!part || (!chosen(part) && !(named.test(all[i - 1] ?? '') && !verbs.test(part)))) return part
      try {
        return logTag(decodeURIComponent(part))
      } catch {
        return logTag(part)
      }
    })
    .join('/')
