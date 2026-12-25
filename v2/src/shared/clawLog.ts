import type { ClawLogEntry } from './clawTools'

export const logLevels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const
export type LogLevel = (typeof logLevels)[number]
// The gateway keeps writing. HQ holds the newest lines and draws fewer of them.
export const logBuffer = 2000
export const logShown = 250

const names: Record<string, LogLevel> = {
  trace: 'trace',
  silly: 'trace',
  debug: 'debug',
  warn: 'warn',
  warning: 'warn',
  error: 'error',
  err: 'error',
  fatal: 'fatal',
  crit: 'fatal',
  critical: 'fatal',
}
export const logLevel = (name: string): LogLevel => names[name.toLowerCase()] ?? 'info'
// A plain line states its level near the start, if at all. The rest of it can be anything.
export function textLevel(line: string): LogLevel {
  const head = line.slice(0, 64).toUpperCase()
  if (head.includes('FATAL')) return 'fatal'
  if (head.includes('ERROR') || head.includes('[ERR]') || head.includes(' ERR ')) return 'error'
  if (head.includes('WARN') || head.includes('[WRN]')) return 'warn'
  if (head.includes('DEBUG') || head.includes('[DBG]')) return 'debug'
  if (head.includes('TRACE') || head.includes('[TRC]')) return 'trace'
  return 'info'
}
// The same choice decides what is drawn and what is saved.
export function matchingLog(entries: ClawLogEntry[], query: string, levels: readonly string[]) {
  const wanted = query.trim().toLowerCase()
  return entries.filter(
    (e) =>
      (!e.level || levels.includes(e.level)) &&
      (!wanted || [e.level, e.source, e.text, e.raw].join('\n').toLowerCase().includes(wanted)),
  )
}
