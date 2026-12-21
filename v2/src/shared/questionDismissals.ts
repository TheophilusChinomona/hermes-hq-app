import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { Message, Thread } from './types'
import { cardsFor, stableCardId } from './chatCards'
import { dismissedTools } from './questions'

// Gateway-scoped Sessions document. The physical call position survives folded
// messages, repeated call IDs and prepends. Never publish a transient row ID.
export function dismissalDigest(profile: string, sid: string, row: Message) {
  if (!profile || !sid || row.role !== 'tool' || (row.name !== 'clarify' && row.name !== 'ask_to_act')) return
  const source = row.questionSource ?? row.id
  if (!/^(stored-call-[1-9]\d*-\d+|row:[1-9]\d*)$/.test(source)) return
  const [card] = cardsFor(row)
  if (!card || card.readOnly || row.pending) return
  const data = JSON.stringify(['v3', profile, sid, source, row.name, stableCardId(card)])
  return bytesToHex(sha256(new TextEncoder().encode(data)))
}

export function questionDigests(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)))].slice(
        -256,
      )
    : []
}

export function applyDismissals(t: Thread, known: Set<string>, publish = true) {
  const sid = t.storedId || t.sid
  if (!sid || t.profile.startsWith('room:')) return t
  const closed = t.rows.some((row) => row.dismissedCall) ? dismissedTools(t.rows) : undefined
  let rows: Message[] | undefined
  for (const [i, row] of t.rows.entries()) {
    const dismissed = row.questionDismissed || closed?.has(row)
    if (dismissed ? !publish : !known.size) continue
    const digest = dismissalDigest(t.profile, sid, row)
    if (!digest) continue
    if (dismissed) known.add(digest)
    else if (known.has(digest)) (rows ??= t.rows.slice())[i] = { ...row, questionDismissed: true }
  }
  return rows ? { ...t, rows } : t
}
