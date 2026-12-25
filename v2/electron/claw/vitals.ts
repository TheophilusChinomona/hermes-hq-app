import { record } from '../../src/shared/identity'
import type { ClawRow } from '../../src/shared/clawTools'
import { label, parts, rows, safe, strings, text, type Data } from './fields'
import { row, type Page } from './page'
import { bytes, duration, meters } from './systems'

const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
export type Reads = { health?: Data; status?: Data; system?: Data }

/** The gateway process's own figures. The host's reading comes first, then health's, then status's. */
export function vitals({ health, status, system }: Reads) {
  const pick = (key: string) =>
    record([system, health, status].map((read) => read?.[key]).find((v) => v && typeof v === 'object'))
  const loop = pick('eventLoop')
  const memory = pick('processMemory')
  return {
    cpu: number(loop.cpuCoreRatio),
    hostCpu: number(record(loop.cpuBreakdown).hostUtilization),
    delay: number(loop.delayP99Ms) ?? number(loop.p99Ms),
    longest: number(loop.delayMaxMs) ?? number(loop.maxMs),
    mean: number(loop.meanMs),
    busy: number(loop.utilization),
    heap: number(memory.heapUsedBytes),
    rss: number(memory.rssBytes),
  }
}
const percent = (share: number) => Math.max(0, Math.round(share * 100)) + '%'

function sampled(p: Page, name: string, value: number | undefined, shown: string, note?: string) {
  if (value === undefined) return
  const key = 'vitals\n' + name
  const points = [...(p.samples.get(key) ?? []), { label: new Date().toLocaleTimeString(), value }].slice(-60)
  p.samples.set(key, points)
  return { ...row(name, parts(shown, note)), chart: points.length > 1 ? { points, line: true } : undefined }
}
export function activity(p: Page, reads: Reads) {
  const v = vitals(reads)
  p.group('Gateway activity', [
    sampled(
      p,
      'CPU gateway',
      v.cpu === undefined ? undefined : Number((v.cpu * 100).toFixed(1)),
      percent(v.cpu ?? 0),
      v.hostCpu === undefined ? undefined : 'Host ' + percent(v.hostCpu),
    ),
    // Charted in MB so the values under the chart stay readable.
    sampled(
      p,
      'Memory heap',
      v.heap === undefined ? undefined : Number((v.heap / 1024 ** 2).toFixed(1)),
      bytes(v.heap),
      v.rss === undefined ? undefined : 'RSS ' + bytes(v.rss),
    ),
    sampled(
      p,
      'Delay p99',
      v.delay === undefined ? undefined : Number(v.delay.toFixed(1)),
      Math.round(v.delay ?? 0) + ' ms',
      v.longest === undefined ? undefined : 'max ' + Math.round(v.longest) + ' ms',
    ),
  ])
}
export function host(p: Page, system?: Data) {
  if (!system) return
  p.group('Gateway host', [
    row(
      label(system, 'machineName', 'hostname') || 'Gateway host',
      parts(
        label(system, 'osLabel', 'platform'),
        system.arch,
        system.nodeVersion ? 'Node ' + text(system.nodeVersion) : '',
        system.machineName !== system.hostname && system.machineName ? system.hostname : '',
        system.lanAddress,
      ),
    ),
    !!duration(system.uptimeMs) && { ...row('Up ' + duration(system.uptimeMs)), tone: 'good' as const },
    ...meters(p, 'host', system),
  ])
}
export function warnings(p: Page, status?: Data) {
  if (!status) return
  const warn = (title: string, detail: string): ClawRow => ({ ...row(title, detail), tone: 'wait' })
  p.group('Warnings', [
    ...['startupMigrationWarning', 'startupRecoveryWarning', 'installationReplacementWarning']
      .map((key) => text(status[key]))
      .filter(Boolean)
      .map((line) => warn(line, 'Startup warning')),
    ...rows(status.degradedPlugins)
      .filter((d) => text(d.pluginId))
      .map((d) => warn(text(d.pluginId) + ': ' + (text(d.state) || 'degraded'), 'Degraded plugin')),
  ])
}
export function channelSummary(p: Page, status?: Data) {
  p.group(
    'Channel summary',
    strings(status?.channelSummary).map((line) => row(line)),
  )
}
/** What the gateway said when this Mac connected, and what it runs. */
export function connection(p: Page, { health, status, system }: Reads): [string, string][] {
  const hello = p.wire.connection
  const v = vitals({ health, status, system })
  const sessions = record(status?.sessions)
  const list: [string, unknown][] = [
    ['Protocol', hello?.protocol && 'v' + hello.protocol],
    ['Gateway version', hello?.server],
    ['Sign-in method', hello?.method],
    ['Role', hello?.role],
    ['Tick interval', hello?.tick && hello.tick + ' ms'],
    ['Sessions', number(sessions.count)?.toLocaleString()],
    ['Default model', record(sessions.defaults).model],
    [
      'Event loop',
      parts(
        v.mean !== undefined && 'mean ' + v.mean.toFixed(1) + ' ms',
        v.delay !== undefined && 'p99 ' + v.delay.toFixed(1) + ' ms',
        v.busy !== undefined && percent(v.busy) + ' util',
      ),
    ],
    [
      'Process memory',
      parts(v.rss !== undefined && 'RSS ' + bytes(v.rss), v.heap !== undefined && 'Heap ' + bytes(v.heap)),
    ],
  ]
  return list.flatMap(([name, value]) => (text(value) ? [[name, safe(value, 512)] as [string, string]] : []))
}
