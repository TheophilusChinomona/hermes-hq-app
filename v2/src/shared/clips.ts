import { requestLines } from './conversationText'
import type { Attachment } from './types'

// The kinds Hermes can hand a model that listens or watches. The model decides
// in Hermes: one that cannot gets the clip's path instead.
const clip = /\.(?:wav|mp3|m4a|aac|ogg|oga|opus|flac|weba|aiff|aif|amr|mp4|mov|m4v|mkv|avi|mpeg|mpg|3gp|wmv|flv|webm)$/i
export const maxClipBytes = 64 * 1024 * 1024
/** Pictures and clips together, for one message. */
export const maxNativeFiles = 10
export const isClip = (file: Pick<Attachment, 'name' | 'bytes' | 'mime' | 'memo'>) =>
  !file.memo && file.mime !== 'inode/directory' && clip.test(file.name) && file.bytes > 0 && file.bytes <= maxClipBytes

const hint = /^\[(?:Audio|Video) attached at: (.+?)(?: \| [^\]|]*)?\]$/
const note = /^\[The user attached (?:an audio file|a video) at: (.+)\]$/
const inbound = /^\[The user sent (?:an audio file|a video) attachment: '.*?'\. It is saved at: (.+?)\. Its content is not inlined here\..*\]$/
const frames = /^\[Video frames from .+\]$/
const omitted = /^\[audio omitted: not kept in saved history\]$/
const shot = /^\[screenshot(?: detail=\w+)?\]$/

/** Turn the lines Hermes adds for each clip back into a file, and drop the frames
 * and soundtrack notes a video leaves behind. Text without clips is unchanged. */
export function liftClips(text: string) {
  if (!/ attached at: |\[Video frames from |\[The user (?:attached|sent) (?:an audio|a video)/.test(text)) return text
  const kept: string[] = []
  const files: string[] = []
  let group = false
  let changed = false
  for (const { raw, literal } of requestLines(text)) {
    const line = literal ? '' : raw.trim()
    const path = (hint.exec(line) ?? note.exec(line) ?? inbound.exec(line))?.[1]?.trim()
    if (path && !/["\0]/.test(path)) files.push('@file:"' + path + '"')
    else if (frames.test(line)) group = true
    else if (!omitted.test(line) && !(group && shot.test(line))) {
      group = false
      kept.push(raw)
      continue
    }
    changed = true
  }
  if (!changed) return text
  const words = kept.join('\n').trim()
  // Hermes writes this when only a clip was sent.
  return [files.length && words === "What's in this attachment?" ? '' : words, ...files].filter(Boolean).join('\n')
}
