// Only this built-in bundle runs in JavaScriptCore. Documents are arguments, never program text.
import {
  parseDashboard,
  emailDraft as makeEmailDraft,
  tileInstructions,
  nativeFormats,
  liveTileSource,
  legacyMetrics,
  legacyTileFace,
} from '../src/shared/dashboard'
import { NativeTile } from '../src/components/NativeTile'
import { protectedEnvelope, reportDocument } from '../src/components/reportDocument'
import { renderToStaticMarkup } from 'react-dom/server'

export { protectedEnvelope, tileInstructions, liveTileSource }
export const formats = () => JSON.stringify(Object.entries(nativeFormats))
export function emailDraft(
  raw: string,
  index: number,
  ids: string[],
  action: 'trash' | 'file',
  folder: string,
) {
  return makeEmailDraft(parseDashboard(raw).cards[index], ids, action, folder)
}
export function face(raw: string, title: string) {
  const card = legacyTileFace(raw, title)
  return card ? JSON.stringify(card) : ''
}
export function read(raw: string, json: boolean, title: string) {
  if (!json) {
    const scripts = [...raw.matchAll(/<script\b([^>]{0,2048})>([\s\S]*?)<\/script\s*>/gi)].filter((m) =>
      /(?:^|\s)type\s*=\s*(?:"application\/json"|'application\/json'|application\/json)(?=\s|$)/i.test(m[1]),
    )
    const block = scripts.find((m) => /(?:^|\s)id\s*=\s*(?:"hq-tile"|'hq-tile'|hq-tile)(?=\s|$)/i.test(m[1]))
    if (!block) {
      if (
        scripts.length === 1 &&
        scripts[0][2].length <= 64000 &&
        !/<(?!\/?(?:script|title|meta|p|h[123])\b)[a-z]|\s(?:style|role|data-hq-field|data-hermes-send)\s*=/i.test(
          raw,
        )
      ) {
        try {
          const card = legacyMetrics(JSON.parse(scripts[0][2]), title)
          if (card) return JSON.stringify({ cards: [card], seconds: 30 })
        } catch {}
      }
      return ''
    }
    raw = block[2]
  }
  const data = parseDashboard(raw)
  if (data.live) throw Error('Use the live data picker.')
  return JSON.stringify(data)
}
export function report(json: string) {
  return reportDocument(renderToStaticMarkup(<NativeTile data={JSON.parse(json)} full />))
}
