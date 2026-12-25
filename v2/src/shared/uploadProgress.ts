import type { Attachment, DesktopEvent, Message } from './types'

type UploadEvent = Extract<DesktopEvent, { kind: 'upload' }>

// The IPC reply and upload events have separate queues. A reply may arrive
// first. Never leave a spinner running after the send has settled.
export function finishUploads(files: Attachment[] | undefined, failed = false) {
  return files?.map((file) =>
    !file.upload || (failed && file.upload === 'failed')
      ? file
      : { ...file, upload: undefined, uploadPercent: undefined },
  )
}

export function uploadProgress(rows: Message[], event: UploadEvent) {
  const row = rows.find((r) => r.id === event.message)
  if (!row?.files?.some((f) => f.id === event.file)) return rows
  const lateFailure = event.state === 'failed' && (row.delivery === 'failed' || row.delivery === 'unknown')
  if (row.delivery !== 'sending' && !lateFailure) return rows
  const files = row.files.map((f) =>
    f.id === event.file
      ? { ...f, upload: event.state, uploadPercent: event.state === 'uploading' ? event.percent : undefined }
      : f,
  )
  return rows.map((r) => (r === row ? { ...r, files } : r))
}
