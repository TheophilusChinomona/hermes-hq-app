import { maskSecrets } from '../src/shared/maskSecrets'
import { logLevels, type LogLevel } from '../src/shared/gatewayLogs'
import type { GatewayHttp } from './gatewayHttp'

/** The gateway's last 200 log lines, newest first. */
export async function gatewayLogs(http: GatewayHttp, q: { profile: string; level: LogLevel }) {
  if (!Object.hasOwn(logLevels, q.level)) throw Error('Choose a log level.')
  const level = { all: undefined, errors: 'ERROR', warnings: 'WARNING' }[q.level]
  const answer = await http({
    profile: q.profile,
    path: '/api/logs',
    query: { file: 'agent', lines: '200', ...(level ? { level } : {}) },
    timeout: 30000,
  })
  const lines: string[] = Array.isArray(answer.lines)
    ? answer.lines.filter((line) => typeof line === 'string')
    : []
  return lines
    .slice(-200)
    .map((line) => maskSecrets(line.replace(/[\r\n]+$/, '')).slice(0, 16000))
    .reverse()
}
