import { climbs } from './folderPath'
import { draftURL } from './draftLinks'
import { generatedImage, type GeneratedImage } from './generatedImage'
import { record, string } from './identity'
import type { Message } from './types'

export const videoTools = new Set(['video_generate', 'xai_video_edit', 'xai_video_extend'])
const clip = /\.(?:mp4|mov|m4v|webm|mkv|mpe?g|avi)$/i

export type GeneratedVideo = GeneratedImage & { seconds?: number; model?: string }

function source(value: unknown) {
  const path = string(value).trim()
  if (!path || path.length > 8192 || /[\x00-\x1f\x7f]/.test(path)) return
  if (/^https:\/\//i.test(path) && !/\s/.test(path) && draftURL(path)) return path
  if ((/^~?\/(?!\/)/.test(path) || /^[a-z]:[\\/]/i.test(path)) && clip.test(path) && !climbs(path)) return path
}
function object(value: unknown) {
  if (typeof value !== 'string') return record(value)
  if (value.length > 512000 || !value.trimStart().startsWith('{')) return {}
  try { return record(JSON.parse(value)) } catch { return {} }
}
function shape(value: unknown) {
  const [, w, h] = /^(\d{1,4})[:/x](\d{1,4})$/.exec(string(value).trim()) ?? []
  return Number(w) && Number(h) ? Math.min(3, Math.max(1 / 3, Number(w) / Number(h))) : 16 / 9
}

export function generatedVideo(
  m: Pick<Message, 'name' | 'args' | 'imagePath' | 'pending' | 'stopped' | 'toolFailed'> & { result?: unknown },
): GeneratedVideo | undefined {
  if (!videoTools.has(m.name ?? '') || m.toolFailed || m.stopped) return
  const asked = shape(object(m.args).aspect_ratio)
  if (m.pending) return { aliases: [], aspect: asked, pending: true }
  const data = object(m.result)
  if (data.success === false || data.ok === false || data.error || data.is_error || data.status === 'failed') return
  const found = [data.video, m.imagePath, data.public_url].map(source).filter((v) => v !== undefined)
  if (!found.length) return
  const seconds = Number(data.duration)
  return {
    source: found[0],
    aliases: [...new Set(found)],
    aspect: data.aspect_ratio ? shape(data.aspect_ratio) : asked,
    pending: false,
    ...(seconds > 0 && seconds < 36_000 && { seconds }),
    ...(string(data.model) && { model: string(data.model).split('/').slice(-2).join('/').slice(0, 80) }),
  }
}

/** The picture or video a tool made, for granting access to exactly that file. */
export const generatedSource = (m: Message) => generatedImage(m)?.source ?? generatedVideo(m)?.source
