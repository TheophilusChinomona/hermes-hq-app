import type { Face } from './types'
import { headInk } from '../hq/heads/render'

/** The line beside the chats under a Bot. iPhone uses the same ids and names. */
export const chatLineKey = 'hq.bots.chatsUnder.style'
export const chatLines = [
  ['branch', 'Curved Elbows'],
  ['arrows', 'Swept Arrows'],
  ['splines', 'Spline Fan'],
  ['quill', 'Tapered Quill'],
  ['dots', 'Metro Track'],
  ['rail', 'Soft Rail'],
  ['line', 'Line'],
  ['dividers', 'Dividers'],
  ['none', 'No Line'],
] as const
export type ChatLine = (typeof chatLines)[number][0]
export function chatLine(value: unknown): ChatLine {
  return chatLines.find(([id]) => id === value)?.[0] ?? 'branch'
}

/** A Bot's own face color. Black and white faces take the text colors, so the line shows in light and dark. */
export function chatLineTint(face?: Pick<Face, 'color'> & Partial<Pick<Face, 'head'>>) {
  const head = face?.head
  if (head)
    return head.color === 'ink' ? 'var(--text)' : head.color === 'paper' ? 'var(--muted)' : headInk(head)
  const color = face?.color?.toLowerCase()
  if (!color || color === '#fcfcfc' || color === '#ffffff') return 'var(--muted)'
  return color === '#000000' ? 'var(--text)' : color
}

export type LineStatus = 'quiet' | 'unread' | 'waiting' | 'working'
export function lineStatus(chat: { attention?: boolean; running?: boolean; unread?: boolean }): LineStatus {
  return chat.attention ? 'waiting' : chat.running ? 'working' : chat.unread ? 'unread' : 'quiet'
}

/** One stroke or fill. `on` is its strength at rest, `lit` while its row is hovered or open. */
export type LinePart = {
  d?: string
  dot?: [x: number, y: number, r: number]
  /** Stroke width. A part without one is filled. */
  width?: number
  on: number
  lit: number
  cap?: 'round'
  tone?: 'waiting'
  /** Fades in below the Bot's face on its first row. */
  fade?: boolean
}
export type LineRow = {
  style: ChatLine
  height: number
  first: boolean
  last: boolean
  more: boolean
  status: LineStatus
}

const n = (value: number) => Math.round(value * 100) / 100
const reach = 11.5

/** The drawing for one row, with x measured from the middle of the Bot's face. Sizes match iPhone's. */
export function linePartsFor({ style, height: h, first, last, more, status }: LineRow): LinePart[] {
  if (style === 'none' || h <= 0) return []
  const mid = h / 2
  const hot = status === 'unread' || status === 'waiting'
  const tone = status === 'waiting' ? { tone: 'waiting' as const } : {}
  const down = (from: number, to: number) => (to > from ? `M0 ${n(from)}V${n(to)}` : '')
  const part = (value: LinePart) => (value.d === '' ? [] : [value])
  if (style === 'branch' || style === 'arrows') {
    const arrows = style === 'arrows'
    const r = Math.min(8.5, reach * (arrows ? 0.66 : 0.72), Math.max(2, mid - 1))
    const start = Math.max(0, mid - r)
    const tip = more ? reach - (arrows ? 2.5 : 2) : reach
    const width = arrows ? 1.4 : 1.5
    const [on, lit] = arrows ? [0.56, 0.92] : [0.64, 0.94]
    // One path, so the elbow never doubles up where it meets the trunk.
    const arm = `${last ? `M0 0V${n(start)}` : `M0 0V${n(h)}M0 ${n(start)}`}Q0 ${n(mid)} ${n(mid - start)} ${n(mid)}H${n(tip)}`
    return [
      { d: arm, width, on, lit, fade: first },
      ...(arrows && !more
        ? [
            {
              d: `M${n(tip - 3.4)} ${n(mid - 2.9)}L${n(tip)} ${n(mid)}L${n(tip - 3.4)} ${n(mid + 2.9)}`,
              width: 1.45,
              on: 0.88,
              lit: 1,
              cap: 'round' as const,
            },
          ]
        : []),
    ]
  }
  if (style === 'splines') {
    const start = Math.max(0, mid - Math.min(12, mid - 1))
    const tip = reach - 2
    return [
      ...part({ d: down(0, last ? start : h), width: 1.3, on: 0.4, lit: 0.4, fade: first }),
      {
        d: `M0 ${n(start)}C0 ${n(start + (mid - start) * 0.72)} ${n(tip * 0.22)} ${n(mid)} ${n(tip)} ${n(mid)}`,
        width: 1.35,
        on: more ? 0.44 : 0.62,
        lit: 0.96,
        cap: 'round',
      },
      ...(more
        ? []
        : [
            { dot: [tip, mid, 4.7] as LinePart['dot'], on: hot ? 0.24 : 0, lit: 0.24, ...tone },
            { dot: [tip, mid, hot ? 2.5 : 2] as LinePart['dot'], on: hot ? 0.98 : 0.78, lit: 0.98, ...tone },
          ]),
    ]
  }
  if (style === 'quill') {
    const r = Math.min(9.5, reach * 0.74, Math.max(2, mid - 1))
    const start = Math.max(0, mid - r)
    const c = mid - start
    const tip = more ? reach - 2 : reach + 0.5
    const [on, lit] = [more ? 0.56 : 0.74, 0.94]
    const end = last ? start + 1.5 : h
    const top = first ? 1.1 : 0.72
    const bend = c + (tip - c) * 0.55
    return [
      { d: `M${-top} 0H${top}L.72 ${n(end)}H-.72Z`, on, lit, fade: first },
      {
        d:
          `M-.67 ${n(start)}C-.67 ${n(start + c * 0.68)} ${n(c * 0.32)} ${n(mid + 0.79)} ${n(c)} ${n(mid + 0.62)}` +
          `Q${n(bend)} ${n(mid + 0.45)} ${n(tip)} ${n(mid + 0.35)}V${n(mid - 0.35)}` +
          `Q${n(bend)} ${n(mid - 0.45)} ${n(c)} ${n(mid - 0.53)}C${n(c * 0.45)} ${n(mid - 0.55)} .62 ${n(start + c * 0.55)} .62 ${n(start)}Z`,
        on,
        lit,
      },
    ]
  }
  if (style === 'dots') {
    if (more)
      return [
        ...(first ? [] : part({ d: down(0, mid - 6), width: 1.5, on: 0.4, lit: 0.4 })),
        ...(
          [
            [-3, 0.55],
            [0.5, 0.38],
            [4, 0.22],
          ] as const
        ).map(([dy, on]): LinePart => ({ dot: [0, mid + dy, 1.15], on, lit: on })),
      ]
    const gap = hot ? 5 : 4.2
    const x = reach * 0.72
    return [
      ...part({ d: down(0, mid - gap), width: 1.5, on: 0.44, lit: 0.44, fade: first }),
      ...(last ? [] : part({ d: down(mid + gap, h), width: 1.5, on: 0.4, lit: 0.4 })),
      // The stop is a ring at rest and fills in while its chat wants attention or is pointed at.
      { dot: [0, mid, 3.2], width: 1.6, on: hot ? 0 : 0.8, lit: 0.8, ...tone },
      { dot: [0, mid, 3.2], on: hot ? 0.94 : 0, lit: 1, ...tone },
      {
        d: `M${n(x - 2.1)} ${n(mid - 2.5)}L${n(x + 0.9)} ${n(mid)}L${n(x - 2.1)} ${n(mid + 2.5)}`,
        width: 1.35,
        on: 0.55,
        lit: 0.96,
        cap: 'round',
      },
    ]
  }
  if (style === 'rail') {
    const top = first ? 3 : 0
    const end = last ? Math.min(h, mid + 5) : h
    const x = Math.max(4.2, Math.min(5.5, reach - 7))
    return [
      ...part({ d: down(top, end), width: 2, on: 0.4, lit: 0.4 }),
      { d: down(Math.max(top, mid - 7), mid + 7), width: 2.3, on: 0, lit: 0.92, cap: 'round' },
      more
        ? { dot: [n(x + 2.8), mid, 1.3], on: 0.56, lit: 0.56 }
        : {
            d:
              `M${n(x)} ${n(mid - 4.2)}V${n(mid - 1.5)}Q${n(x)} ${n(mid + 0.6)} ${n(x + 2.1)} ${n(mid + 0.6)}H${n(x + 6.4)}` +
              `M${n(x + 4.2)} ${n(mid - 1.6)}L${n(x + 6.7)} ${n(mid + 0.6)}L${n(x + 4.2)} ${n(mid + 2.8)}`,
            width: 1.35,
            on: hot ? 0.82 : 0.54,
            lit: 0.98,
            cap: 'round',
          },
    ]
  }
  return part({ d: down(0, last ? h - 7 : h), width: 1.5, on: 0.58, lit: 0.88, fade: first })
}
