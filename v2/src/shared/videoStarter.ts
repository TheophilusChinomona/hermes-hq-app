import type { Attachment } from './types'

type Media = 'image' | 'audio' | 'video'
export type VideoSlot = { id: string; label: string; media: Media; optional?: boolean }
type Kind = { id: string; label: string; ask: string; slots: VideoSlot[] }
export const videoKinds: Kind[] = [
  { id: 'words', label: 'From words', ask: 'What should happen?', slots: [] },
  { id: 'animate', label: 'Animate a photo', ask: 'How should it move?', slots: [{ id: 'photo', label: 'Photo', media: 'image' }] },
  { id: 'star', label: 'Star a person or product', ask: 'What should they do?', slots: [{ id: 'subject', label: 'Photo of them', media: 'image' }, { id: 'subject2', label: 'Another photo', media: 'image', optional: true }] },
  { id: 'frames', label: 'First and last frame', ask: 'What happens in between?', slots: [{ id: 'first', label: 'First frame', media: 'image' }, { id: 'last', label: 'Last frame', media: 'image' }] },
  { id: 'storyboard', label: 'Storyboard', ask: 'Write one shot per line', slots: [] },
  { id: 'talking', label: 'Talking photo', ask: 'Anything else about the look?', slots: [{ id: 'photo', label: 'Photo', media: 'image' }, { id: 'sound', label: 'Voice or sound', media: 'audio' }] },
  { id: 'edit', label: 'Edit or extend a clip', ask: 'What should change or happen next?', slots: [{ id: 'clip', label: 'Clip', media: 'video' }] },
]
export const videoLengths = ['', '4', '5', '6', '8', '10', '15']
export const videoShapes = [['', 'Any shape'], ['16:9', 'Wide'], ['9:16', 'Tall'], ['1:1', 'Square']] as const

const roles: Record<string, string> = {
  photo: 'Animate the attached picture %@.',
  subject: 'Keep the person or product in the attached picture %@ looking the same in the video.',
  subject2: 'Also use the attached picture %@ to keep them looking the same.',
  first: 'Use the attached picture %@ as the first frame.',
  last: 'Use the attached picture %@ as the last frame.',
  sound: 'Make the person in the picture speak or move to the attached audio %@.',
  clip: 'Start from the attached clip %@.',
}
const extra: Record<Media, RegExp> = {
  image: /\.(?:png|jpe?g|webp|gif|heic|avif|bmp)$/i,
  audio: /\.(?:mp3|wav|m4a|aac|ogg|opus|flac)$/i,
  video: /\.(?:mp4|mov|m4v|webm|mkv)$/i,
}
export const fitsSlot = (slot: VideoSlot, file: Pick<Attachment, 'mime' | 'name'>) =>
  file.mime.startsWith(slot.media + '/') || extra[slot.media].test(file.name)

export type VideoIdea = {
  kind: string
  text: string
  files: Record<string, Pick<Attachment, 'name' | 'id'> | undefined>
  seconds: string
  shape: string
}
/** What is still needed, or nothing when the draft can be written. */
export function videoMissing({ kind, text, files }: VideoIdea) {
  const chosen = videoKinds.find((k) => k.id === kind)
  if (!chosen) return 'Choose what to make.'
  const slot = chosen.slots.find((s) => !s.optional && !files[s.id])
  if (slot) return 'Choose a file for each part.'
  if (!text.trim() && !chosen.slots.length) return 'Describe the video.'
}
/** Plain words for the message field. The bot decides how to make it, with the model set up for it. */
export function videoPrompt({ kind, text, files, seconds, shape }: VideoIdea) {
  const chosen = videoKinds.find((k) => k.id === kind)
  if (!chosen) return ''
  const words = text.trim()
  const shots = words.split('\n').map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean)
  const ratio = videoShapes.find(([value]) => value && value === shape)
  return [
    kind === 'storyboard' ? 'Make one video with these shots, in order:' : kind === 'edit' ? 'Edit or extend a video for me.' : 'Make a video for me.',
    kind === 'storyboard' ? shots.map((shot, i) => i + 1 + '. ' + shot).join('\n') : words,
    chosen.slots.flatMap((slot) => files[slot.id] ? [roles[slot.id].replace('%@', () => '“' + files[slot.id]!.name + '”')] : []).join('\n'),
    [videoLengths.includes(seconds) && seconds && 'Length: about ' + seconds + ' seconds.', ratio && 'Shape: ' + ratio[1].toLowerCase() + ' (' + ratio[0] + ').'].filter(Boolean).join(' '),
  ].filter(Boolean).join('\n\n')
}
/** Keeps what was already written, and puts the request under it. */
export const addToDraft = (draft: string, prompt: string) => [draft.trimEnd(), prompt].filter(Boolean).join('\n\n')
