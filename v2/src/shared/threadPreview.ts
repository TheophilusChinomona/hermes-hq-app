import { uiText } from './localization'
import { isPicture } from './pictures'
import type { Attachment, Message } from './types'

/** What a thread's first message brought: up to three photos and a count, its files, and its voice memo. */
export function threadPreview(first: Message | undefined) {
  if (!first || first.protectedTurn) return
  const files = first.files ?? []
  const memo = !!first.isVoiceMemo || files.some((file) => file.memo)
  const kept = files.filter((file) => !file.memo)
  const photos = kept.filter((file: Attachment) => isPicture(file))
  const others = kept.filter((file) => !isPicture(file))
  if (!memo && !kept.length) return
  const words = [
    ...(photos.length
      ? [photos.length === 1 ? uiText('1 photo') : uiText('%d photos').replace('%d', String(photos.length))]
      : []),
    ...(memo ? [uiText('Voice memo')] : []),
    ...others.map((file) => uiText('File, %@').replace('%@', () => file.name)),
  ].join(', ')
  return {
    photos: photos.slice(0, 3),
    more: Math.max(0, photos.length - 3),
    files: others,
    memo,
    words,
    mine: first.role === 'user',
  }
}
