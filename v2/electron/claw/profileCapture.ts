import { pretty, rows, strings, text, type Data } from './fields'
import { object } from './config'
import type { ClawWord } from '../../src/shared/clawWords'
import { body, row, screen, worded, type Completed } from './page'
import { bytes } from './systems'
import { save } from './transfers'

// The part of the answer a profiler opens. A gateway can wrap it or send it as text.
export function profilerData(result: Data, kind: 'cpu' | 'heap') {
  for (let value of [result.profile, result[kind + 'Profile'], result]) {
    if (typeof value === 'string')
      try {
        value = JSON.parse(value)
      } catch {
        continue
      }
    if (
      object(value) &&
      (kind === 'cpu' ? Array.isArray(value.nodes) && value.nodes.length : object(value.head))
    )
      return value
  }
}
export function heapSummary(result: Data) {
  return rows(result.summary)
    .slice(0, 5)
    .map(
      (item) =>
        (bytes(item.selfBytes ?? item.totalBytes) || '0 B') + ' · ' + (strings(item.stack)[0] || 'unknown'),
    )
    .join('\n')
}
export function captured(name: string, method: string, result: Data): Completed {
  const kind = method === 'diagnostics.cpuProfile' ? 'cpu' : 'heap'
  const profile = profilerData(result, kind)
  const summary = kind === 'heap' ? heapSummary(result) : ''
  const ms = typeof result.actualDurationMs === 'number' ? result.actualDurationMs : 5000
  const words: ClawWord[] = [
    kind === 'cpu' ? ['Captured %@ ms CPU profile.', String(ms)] : ['Captured 5s heap allocation profile.'],
  ]
  const extension = kind + 'profile'
  return {
    notice: 'Capture complete.',
    next: screen(name, (page) => {
      const file = profile ?? result
      const action =
        !!page.host.save &&
        page.edit(
          'Save profile',
          method,
          [],
          profile
            ? 'Save this capture as a .' +
                extension +
                ' file that a profiler can open. It names files and functions on the gateway.'
            : 'Save this capture as a JSON file. It names files and functions on the gateway.',
          () =>
            save(page, 'openclaw-' + kind, Buffer.from(JSON.stringify(file)), profile ? extension : 'json'),
        )
      page.group('Result', [
        profile
          ? { ...worded(name, words, action), ...(summary ? { body: summary } : {}) }
          : body(name, pretty(result), action),
        !!text(result.path) && row('Saved on gateway', text(result.path)),
      ])
    }),
  }
}
