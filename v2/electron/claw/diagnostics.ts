import { record } from '../../src/shared/identity'
import { date, label, parts, pretty, rows, safe, scrub, strings, text } from './fields'
import { body, row, screen, type Page } from './page'

function formatLog(line: string) {
  try {
    const raw = JSON.parse(line)
    const data = record(scrub(raw))
    const meta = record(data._meta)
    const description = parts(
      data.time ?? meta.date,
      meta.logLevelName ?? data.level,
      data.message ?? data.msg,
      ...Object.keys(data)
        .filter((k) => /^\d+$/.test(k))
        .map((k) => (typeof data[k] === 'object' ? JSON.stringify(data[k]) : data[k])),
    )
    return safe(description || JSON.stringify(scrub(raw)), 4096)
  } catch {
    return safe(line, 4096)
  }
}
function feed() {
  let file = '',
    cursor: number | undefined,
    lines: string[] = []
  return async (p: Page) => {
    const result = await p.call('logs.tail', {
      limit: 500,
      maxBytes: 250000,
      ...(cursor !== undefined ? { cursor } : {}),
    })
    const name = text(result.file)
    if (result.reset === true || file !== name || cursor === undefined) lines = []
    file = name
    cursor = typeof result.cursor === 'number' ? result.cursor : undefined
    const added = strings(result.lines).map(formatLog)
    lines = lines.concat(added).slice(-500)
    p.refreshAfter = 5000
    p.group('Live logs', [
      row(
        file || 'Gateway log',
        parts(
          'Latest ' + lines.length + ' lines · refreshes every 5 seconds',
          result.truncated ? 'Older entries truncated' : '',
        ),
      ),
    ])
    p.group(
      'Newest first',
      lines
        .slice()
        .reverse()
        .map((line) => row(line.slice(0, 160), line.slice(160))),
    )
  }
}
export async function diagnostics(p: Page) {
  if (p.can('logs.tail'))
    p.group('Logs', [
      row(
        'Follow gateway logs',
        'Read up to 500 lines with automatic refresh.',
        p.link('Follow logs', () => screen('Live logs', feed())),
      ),
    ])
  if (p.can('status'))
    await p.part('Status', async () => {
      const status = await p.call('status', { includeChannelSummary: true })
      p.group('Gateway', [
        row(
          'Runtime',
          parts(
            status.runtimeVersion ?? status.version,
            status.platform,
            status.status,
            date(status.startedAtMs),
          ),
        ),
        !!status.channelSummary && body('Channels', pretty(status.channelSummary)),
        body('Gateway details', pretty(status)),
      ])
    })
  if (p.can('health'))
    await p.part('Health', async () => {
      const health = await p.call('health', { probe: false })
      p.group('Health', [
        body(
          'Last health check',
          pretty(health),
          p.operation(
            'Probe channels',
            'health',
            [],
            'Check the gateway’s channel connections. This may contact connected services.',
            { probe: true },
            {
              grant: 'write',
              timeout: 60000,
              done: (res) => ({
                notice: 'Health check completed.',
                next: screen('Channel health', (q) =>
                  q.group('Results', [body('Channel probe', pretty(res))]),
                ),
              }),
            },
          ),
        ),
      ])
    })
  await p.part('System information', async () => {
    const system = await p.optional('system.info')
    if (system) p.group('System information', [body('Gateway host', pretty(system))])
  })
  await p.part('Presence', async () => {
    const current = await p.optional('system-presence')
    p.group(
      'Active clients',
      rows(current?.items ?? current?.presence).map((u) =>
        row(
          label(u, 'host', 'displayName', 'instanceId', 'deviceId'),
          parts(u.mode, u.platform, u.version, u.ip, date(u.ts)),
        ),
      ),
    )
  })
}
