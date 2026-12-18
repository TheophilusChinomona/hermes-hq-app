import { record, string } from './identity'
import type { Attachment, RoomFile } from './types'

// Hermes defines these decimal byte limits for a single group message in
// session_rules/hosted_attachments.py. Validate before uploading any bytes.
export function groupFileError(files: Attachment[]): string | undefined {
  if (files.length > 8) return 'Attach up to 8 files to a group message.'
  if (files.some((f) => f.mime === 'inode/directory')) return 'Choose individual files for a group chat.'
  if (files.some((f) => !Number.isSafeInteger(f.bytes) || f.bytes <= 0 || f.bytes > 15_000_000))
    return 'Group files must have content and be 15 MB or smaller.'
  if (files.reduce((size, file) => size + file.bytes, 0) > 25_000_000)
    return 'Keep group attachments under 25 MB in total.'
}

export function roomAttachments(room_id: string, event_id: string, value: unknown): Attachment[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const data = record(entry),
      attachment_id = string(data.attachment_id)
    if (!attachment_id || !string(data.name)) return []
    const roomFile: RoomFile = { room_id, event_id, attachment_id }
    return [
      {
        id: JSON.stringify(roomFile),
        name: string(data.name),
        mime: string(data.mime) || 'application/octet-stream',
        bytes: Number(data.size) || 0,
        roomFile,
      },
    ]
  })
}
