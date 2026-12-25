import { uiText } from './localization'
import type { Attachment } from './types'

// Native Chat supports sixteen references. The Share extension and
// hosted rooms have independent payload contracts and smaller limits.
export const maxChatFiles = 16
export const chatFileLimitMessage = 'Attach up to ' + maxChatFiles + ' files at a time.'
export const defaultAttachmentMB = 100
export const megabyte = 1024 * 1024

export function validAttachmentMB(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= defaultAttachmentMB
}

export function attachmentLimitError(bytes: number, limit = defaultAttachmentMB) {
  if (bytes > limit * megabyte)
    return limit < defaultAttachmentMB
      ? 'This file exceeds the ' +
          limit +
          uiText(' MB limit on this Mac. Change Largest attachment in Settings or choose a smaller file.')
      : 'Choose a file up to ' + defaultAttachmentMB + ' MB.'
}

export function draftLimitError(files: Attachment[], limit = defaultAttachmentMB) {
  for (const file of files) {
    const message = attachmentLimitError(file.bytes, limit)
    if (message) return message
  }
}
