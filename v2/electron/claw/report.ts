import { record } from '../../src/shared/identity'
import type { ClawRow } from '../../src/shared/clawTools'
import { label, parts, rows, safe, text, type Data } from './fields'
import { body, row, type Page } from './page'
import { openLink } from './wizard'
export function report(p: Page, d: Data): ClawRow[] {
  const heading = text(d.title)
  const kind = text(d.type)
  switch (kind) {
    case 'text':
      return [body(heading || 'Notes', text(d.text))]
    case 'metrics':
    case 'stat':
    case 'metric':
    case 'kpi':
    case 'number':
      return (kind === 'metrics' ? rows(d.items) : [d])
        .filter((it) => label(it, 'label', 'title') && text(it.value))
        .map((it) => row(label(it, 'label', 'title'), parts(it.value, it.detail)))
    case 'chart': {
      const points = rows(d.points)
        .slice(0, 40)
        .flatMap((it) => {
          const value = it.value
          if (
            !text(it.label) ||
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            Math.abs(value) > Number.MAX_SAFE_INTEGER
          )
            return []
          return [{ label: safe(it.label, 300), value }]
        })
      if (points.length) return [{ ...row(heading || 'Chart'), chart: { points, line: d.style === 'line' } }]
      break
    }
    case 'table': {
      if (
        !Array.isArray(d.columns) ||
        !Array.isArray(d.rows) ||
        !d.columns.length ||
        d.columns.length > 8 ||
        d.columns.some((c) => !text(c))
      )
        break
      const columns: string[] = d.columns.map((c) => safe(c, 500))
      const data = d.rows
        .slice(0, 40)
        .filter(Array.isArray)
        .map((cells) => columns.map((_, i) => safe(cells[i], 4096)))
      return [{ ...row(heading || 'Table'), table: { columns, rows: data } }]
    }
    case 'list':
    case 'links':
      return (Array.isArray(d.items) ? d.items : []).slice(0, 20).map((item) => {
        const o = record(item)
        return row(
          text(item) || text(o.label),
          text(o.detail),
          kind === 'links' && !!o.url && openLink(p, text(o.url), 'board.get', 'write', 'Open website'),
        )
      })
  }
  return [row(heading || 'Report section', 'This block is unavailable.')]
}
