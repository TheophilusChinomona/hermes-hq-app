import { climbs } from './folderPath'
import { draftURL } from './draftLinks'
import { record, string } from './identity'
import { lineStarts } from './mediaText'
import type { Message } from './types'

const picture = /\.(?:png|jpe?g|gif|webp|bmp|avif|heic|heif|tiff?)$/i

function source(value: unknown) {
  const path = string(value).trim()
  if (!path || path.length > 4096 || /[\x00-\x1f\x7f]/.test(path)) return
  if (/^https:\/\//i.test(path) && !/\s/.test(path) && draftURL(path)) return path
  if ((/^~?\/(?!\/)/.test(path) || /^[a-z]:[\\/]/i.test(path)) && picture.test(path) && !climbs(path)) return path
}

function object(value: unknown) {
  if (typeof value !== 'string') return record(value)
  if (value.length <= 512000 && value.trimStart().startsWith('{')) {
    try {
      return record(JSON.parse(value))
    } catch {
      /* Non-structured tool output. */
    }
  }
  return {}
}

export type GeneratedImage = {
  source?: string
  aliases: string[]
  aspect: number
  pending: boolean
}

// The host path is readable by the selected gateway. The path visible
// inside an agent container is only a possible echo, never a file grant.
export function generatedImage(
  m: Pick<Message, 'name' | 'args' | 'imagePath' | 'pending' | 'stopped' | 'toolFailed'> & {
    result?: unknown
  },
): GeneratedImage | undefined {
  if (m.name !== 'image_generate' || m.toolFailed || m.stopped) return
  const args = object(m.args)
  const hint = string(args.aspect_ratio).toLowerCase()
  const ratio = hint === 'portrait' ? 9 / 16 : hint === 'square' ? 1 : 16 / 9
  if (m.pending) return { aliases: [], aspect: ratio, pending: true }
  const data = object(m.result)
  if (data.success === false || data.ok === false || data.error || data.is_error || data.status === 'failed')
    return
  const first = Array.isArray(data.images) ? data.images[0] : undefined
  const primary = [
    data.host_image,
    m.imagePath,
    data.image,
    data.image_path,
    data.path,
    data.file,
    first,
    record(first).path,
    record(first).url,
  ]
    .map(source)
    .find(Boolean)
  if (!primary) return
  const aliases = new Set([primary])
  for (const candidate of [
    data.host_image,
    data.image,
    data.agent_visible_image,
    data.image_path,
    m.imagePath,
  ]) {
    const value = source(candidate)
    if (value) aliases.add(value)
  }
  const size = /^(\d{1,6})\s*[x×]\s*(\d{1,6})$/i.exec(string(data.pixel_size).trim())
  const aspect = size && Number(size[1]) && Number(size[2]) ? Number(size[1]) / Number(size[2]) : ratio
  return { source: primary, aliases: [...aliases], aspect, pending: false }
}

// Match only this tool's own media. Preserve other deliverables, quotations,
// inline code, fenced examples, and literal user input. Stored rows stay intact.
export function withoutImageEcho(m: Message, aliases: Set<string>) {
  if (
    !aliases.size ||
    m.role !== 'assistant' ||
    m.pending ||
    m.protectedTurn ||
    m.author ||
    m.delivery ||
    m.commentary ||
    m.update ||
    m.decision ||
    m.sourceLine ||
    m.replyContext
  )
    return m
  let files = m.files?.filter((f) => !f.path || !aliases.has(f.path))
  let text = m.text
  if ([...aliases].some((alias) => text.includes(alias))) {
    let fence = ''
    const lines = text.split('\n')
    const kept = lines.map((line) => {
      const start = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1]
      if (fence) {
        if (start?.startsWith(fence) && line.trim() === start) fence = ''
        return line
      }
      if (start) {
        fence = start
        return line
      }
      if (/^(?:    |\t|>)/.test(line)) return line
      if (aliases.has(line.trim())) return ''
      return line.replace(
        /(\x60+)([^\x60]*?)\1|!?\[[^\]\n]*\]\(\s*(?:#media:)?([^\s)\n]+)\s*\)/g,
        (match, code, _body, link) => (!code && aliases.has(link) ? '' : match),
      )
    })
    const joined = kept.join('\n')
    text = joined.trim()
    // Keep the remaining files beside the same words.
    const before = lineStarts(lines)
    const after = lineStarts(kept)
    const lead = joined.length - joined.trimStart().length
    files = files?.map((file) => {
      if (!file.at) return file
      const offset = after[before.indexOf(file.at)] ?? 0
      return { ...file, at: Math.max(0, Math.min(text.length, offset - lead)) }
    })
  }
  if (text === m.text && files?.length === m.files?.length) return m
  if (!text && !files?.length && !m.reaction && !m.reactions?.length) return
  return { ...m, text, files }
}
