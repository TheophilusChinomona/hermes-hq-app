import type { CardPhoto, CardPhotoRequest } from '../src/shared/cardPhotos'
import { AttachmentQueue } from '../src/shared/attachmentQueue'
import { previewURL } from '../src/shared/browser'
import { attribute, publicPart, title, type Part } from './linkPreview'

// Photos on result cards. The bot names them, so every address is checked and pinned like a link preview,
// without cookies, and only real picture bytes reach the window.
const pictureLimit = 32 * 1024 * 1024
const pageLimit = 256 * 1024
const pixelLimit = 100_000_000
const sentLimit = 8 * 1024 * 1024

/** What the bytes are, whatever the server calls them. SVG is never a photo here. */
export function photoKind(data: Buffer): { mime: string; width: number; height: number } | undefined {
  const ascii = (from: number, to: number) => data.toString('latin1', from, to)
  if (data.length < 24) return
  if (ascii(1, 4) === 'PNG' && data[0] === 0x89)
    return { mime: 'image/png', width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
  if (/^GIF8[79]a$/.test(ascii(0, 6)))
    return { mime: 'image/gif', width: data.readUInt16LE(6), height: data.readUInt16LE(8) }
  if (data[0] === 0xff && data[1] === 0xd8) {
    for (let i = 2; i + 9 < data.length;) {
      if (data[i] !== 0xff) return
      const marker = data[i + 1]
      if (marker === 0xff) {
        i++
        continue
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { mime: 'image/jpeg', height: data.readUInt16BE(i + 5), width: data.readUInt16BE(i + 7) }
      i += 2 + data.readUInt16BE(i + 2)
    }
    return
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP' && data.length >= 30) {
    const form = ascii(12, 16)
    if (form === 'VP8X')
      return { mime: 'image/webp', width: data.readUIntLE(24, 3) + 1, height: data.readUIntLE(27, 3) + 1 }
    if (form === 'VP8 ')
      return {
        mime: 'image/webp',
        width: data.readUInt16LE(26) & 0x3fff,
        height: data.readUInt16LE(28) & 0x3fff,
      }
    if (form === 'VP8L') {
      const bits = data.readUInt32LE(21)
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
    return
  }
  if (ascii(4, 8) === 'ftyp' && /avi[fs]/.test(ascii(8, 32))) {
    const at = data.subarray(0, 4096).indexOf('ispe', 0, 'latin1')
    if (at > 0 && at + 16 <= data.length)
      return { mime: 'image/avif', width: data.readUInt32BE(at + 8), height: data.readUInt32BE(at + 12) }
  }
}

const things = new Set([
  'product',
  'individualproduct',
  'productgroup',
  'productmodel',
  'offer',
  'hotel',
  'lodgingbusiness',
  'resort',
  'motel',
  'inn',
  'bedandbreakfast',
  'hostel',
  'vacationrental',
  'accommodation',
])
const others = new Set([
  'author',
  'publisher',
  'review',
  'reviews',
  'creator',
  'brand',
  'organization',
  'provider',
  'seller',
  'manufacturer',
  'breadcrumb',
  'breadcrumblist',
])
const typesOf = (node: Record<string, unknown>) =>
  [node['@type']].flat().map((type) =>
    String(type)
      .replace(/^.*[/#]/, '')
      .toLowerCase(),
  )

function linkedPhotos(html: string) {
  const main: string[] = [],
    rest: string[] = []
  const add = (value: unknown, list: string[]) => {
    for (const item of [value].flat()) {
      if (typeof item === 'string') list.push(item)
      else if (item && typeof item === 'object') {
        const { url, contentUrl } = item as Record<string, unknown>
        add(contentUrl ?? url, list)
      }
    }
  }
  const walk = (node: unknown, depth: number, inside: boolean) => {
    if (depth > 8 || !node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.slice(0, 200).forEach((item) => walk(item, depth + 1, inside))
    const data = node as Record<string, unknown>
    const types = typesOf(data)
    if (types.some((type) => others.has(type))) return
    const thing = inside || types.some((type) => things.has(type))
    for (const [key, value] of Object.entries(data)) {
      const name = key.toLowerCase()
      if (['image', 'photo', 'photos'].includes(name)) add(value, thing ? main : rest)
      else if (!others.has(name)) walk(value, depth + 1, thing)
    }
  }
  for (const [, tag, body] of html.matchAll(/<script\b([^>]{0,2048})>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/application\/ld\+json/i.test(attribute(' ' + tag + ' ', 'type'))) continue
    try {
      walk(JSON.parse(body), 0, false)
    } catch {
      /* Many shops ship broken metadata. The other tags still work. */
    }
  }
  return { main, rest }
}

// The iPhone's rules for what is a site's own mark or an empty stand-in, not a photo.
const notPhotos =
  /\.svgz?$|(?:^|[/_.-])(?:favicon|apple-touch-icon|mask-icon|mstile)(?:[._/-]|$)|share[-_]?banner|og[-_]?default|default[-_]?og|no[-_]?image|image[-_]?not[-_]?found|placeholder|spacer\.gif|blank\.gif|1x1\./i
const vector = /[?&](?:format|fm|f|ext|type)=svgz?(?:&|$)/i
const logo =
  /^(?:(?:site|brand|store|company|header|footer|nav)[-_])?logo(?:[-_]?(?:dark|light|white|black|color|colour|header|footer|nav|main|default|primary|small|large|sm|md|lg|icon|mark|wordmark|\d+x\d+|\d+))*(?:\.[a-z0-9]+)?$/i
const absolute = (raw: string, base: URL) => {
  try {
    return previewURL(new URL(raw.trim(), base).href)
  } catch {
    return
  }
}
/** The page's own product or hotel photos, best first. */
export function pagePhotos(html: string, page: URL) {
  const { main, rest } = linkedPhotos(html)
  const social: string[] = [],
    linked: string[] = []
  const metas: Record<string, string> = {}
  let base = page
  for (const [tag] of html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .matchAll(/<(?:link|meta|base)\s[^<>]{1,4096}>/gi)) {
    if (/^<base/i.test(tag)) {
      base = absolute(title(attribute(tag, 'href')), page) ?? page
      continue
    }
    const name = (attribute(tag, 'property') || attribute(tag, 'name')).toLowerCase()
    const value = title(attribute(tag, 'content'))
    if (value) metas[name] ??= value
    if (/\bimage_src\b/i.test(attribute(tag, 'rel'))) linked.push(title(attribute(tag, 'href')))
  }
  for (const name of ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'])
    if (metas[name]) social.push(metas[name])
  const found = new Map<string, URL>()
  for (const raw of [...main, ...social, ...linked, ...rest]) {
    const url = raw.trim() ? absolute(raw, base) : undefined
    if (
      !url ||
      url.href === page.href ||
      notPhotos.test(url.pathname) ||
      vector.test(url.search) ||
      logo.test(url.pathname.split('/').pop()!)
    )
      continue
    found.set(url.href, url)
    if (found.size >= 6) break
  }
  return [...found.values()]
}

type Kind = 'page' | 'picture'
const readPart = (url: URL, kind: Kind, signal: AbortSignal) =>
  publicPart(
    url,
    kind === 'page'
      ? {
          accept: 'text/html,application/xhtml+xml',
          limit: pageLimit,
          whole: false,
          type: (mime) => ['text/html', 'application/xhtml+xml'].includes(mime),
        }
      : {
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          limit: pictureLimit,
          whole: true,
          type: (mime) => mime.startsWith('image/') && !mime.includes('svg'),
        },
    signal,
  )

type Shrink = (data: Buffer, mime: string, edge: number) => { data: Buffer; mime: string } | undefined
export class ProductPhotos {
  private queue = new AttachmentQueue(3)
  private photos = new Map<string, { until: number; size: number; value: Promise<CardPhoto> }>()
  private pages = new Map<string, { until: number; value: Promise<URL[]> }>()
  constructor(
    private shrink: Shrink,
    private read: (url: URL, kind: Kind, signal: AbortSignal) => Promise<Part> = readPart,
  ) {}

  /** The first photo that loads, else the store's or hotel's own one. */
  async get(request: CardPhotoRequest): Promise<CardPhoto> {
    const list = (value: unknown, max: number) =>
      (Array.isArray(value) ? value : [])
        .slice(0, max)
        .flatMap((raw) => (typeof raw === 'string' ? (previewURL(raw) ?? []) : []))
    const urls = list(request?.urls, 13),
      pages = list(request?.pages, 4)
    const edge = request?.full === true ? 2000 : 480
    for (const url of urls) {
      const photo = await this.photo(url, edge)
      if (photo.data) return photo
    }
    for (const page of pages)
      for (const url of await this.page(page)) {
        const photo = await this.photo(url, edge)
        if (photo.data) return photo
      }
    return {}
  }

  private photo(url: URL, edge: number) {
    const key = edge + ' ' + url.href
    const kept = this.photos.get(key)
    if (kept && kept.until > Date.now()) return kept.value
    this.photos.delete(key)
    const entry = {
      until: Infinity,
      size: 0,
      value: this.queue.run(() => this.load(url, edge)).catch(() => ({}) as CardPhoto),
    }
    this.photos.set(key, entry)
    void entry.value.then(({ data }) => {
      entry.until = Date.now() + (data ? 3_600_000 : 300_000)
      entry.size = data?.length ?? 0
      // The oldest pictures go first. A card on screen keeps its own copy.
      let total = 0
      for (const item of this.photos.values()) total += item.size
      for (const [name, item] of this.photos) {
        if (this.photos.size <= 256 && total <= 48 * 1024 * 1024) break
        if (item.until === Infinity) continue
        total -= item.size
        this.photos.delete(name)
      }
    })
    return entry.value
  }
  private async load(url: URL, edge: number): Promise<CardPhoto> {
    const part = await this.follow(url, 'picture', 20_000)
    const kind = photoKind(part.data)
    if (!kind || !kind.width || !kind.height || kind.width * kind.height > pixelLimit) return {}
    // A tracking dot or a spacer is not a photo.
    if (kind.width < 24 || kind.height < 24) return {}
    const small =
      this.shrink(part.data, kind.mime, edge) ??
      (part.data.length <= sentLimit ? { data: part.data, mime: kind.mime } : undefined)
    return small
      ? { url: url.href, data: 'data:' + small.mime + ';base64,' + small.data.toString('base64') }
      : {}
  }

  private page(url: URL) {
    const kept = this.pages.get(url.href)
    if (kept && kept.until > Date.now()) return kept.value
    const entry = { until: Infinity, value: Promise.resolve([] as URL[]) }
    entry.value = this.queue
      .run(async () => {
        const part = await this.follow(url, 'page', 5000)
        return pagePhotos(part.data.toString('utf8'), part.url)
      })
      .then(
        (found) => {
          entry.until = Date.now() + (found.length ? 3_600_000 : 300_000)
          return found
        },
        () => {
          entry.until = Date.now() + 60_000
          return []
        },
      )
    if (this.pages.size >= 64) this.pages.delete(this.pages.keys().next().value!)
    this.pages.set(url.href, entry)
    return entry.value
  }

  // Every hop is checked again. A page that sends us to its sign-in is refused by previewURL.
  private async follow(first: URL, kind: Kind, timeout: number) {
    const signal = AbortSignal.timeout(timeout)
    let next = first
    for (let hop = 0; hop <= 5; hop++) {
      const part = await this.read(next, kind, signal)
      if (!part.location) return part
      const checked = previewURL(new URL(part.location, next).href)
      if (!checked) throw Error('Photo refused')
      next = checked
    }
    throw Error('Too many redirects')
  }
}
