import { SealedFile, type VaultCipher } from './continuity'
import type { FileGrant } from './files'
import { memoTakesFile } from './memoTakes'
import { outboxFile } from './outbox'
import type { GatewayPending } from '../src/shared/memoTakes'

/** Counts what this Mac still holds for a gateway, read from its folder without opening the gateway. */
export function gatewayPending(root: string, cipher: VaultCipher): GatewayPending {
  const rows = <T>(name: string, pick: (saved: unknown) => unknown = (saved) => saved): T[] => {
    const list = pick(new SealedFile<unknown>(root, cipher, name).read())
    return Array.isArray(list) ? list : []
  }
  const queued = rows<{ id: string }>(
    outboxFile,
    (saved) => (saved as { items?: unknown } | undefined)?.items,
  )
  const unconfirmed = rows<{ id: string }>('unconfirmed')
  const drafts = rows<{ files?: FileGrant[] }>('draft-attachments')
  return {
    // A message can sit in both for a moment while it is handed over.
    unsent: new Set([...queued, ...unconfirmed].map((row) => row.id)).size,
    recordings:
      rows(memoTakesFile).length +
      drafts.reduce((n, draft) => n + (draft.files ?? []).filter((grant) => grant?.file?.memo).length, 0),
  }
}
