import type { Attachment } from '../../src/shared/types'
import { memoFallback, messageWords, noSpeech } from '../../src/shared/voiceMemo'

/** The words this Mac heard, or nothing when there is no usable transcript. */
export function spokenWords(file: Pick<Attachment, 'memo'>) {
  const said = file.memo?.transcript ?? ''
  if (!said || said === noSpeech) return ''
  const text = messageWords({ role: 'user', text: '', files: [file as Attachment] })
  return text === memoFallback ? '' : text
}

/** An OpenClaw message has no transcript field, so the words lead the message
 * and any typed caption follows them. */
export function memoMessage(files: Pick<Attachment, 'memo'>[], text: string) {
  if (!files.some((file) => file.memo)) return text
  return [...files.map(spokenWords), text.trim()].filter(Boolean).join('\n\n') || memoFallback
}
