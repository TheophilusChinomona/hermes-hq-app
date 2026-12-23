import { randomUUID } from 'node:crypto'
import { record } from '../../src/shared/identity'
import { pick, toggle, textField, date, label, parts, pretty, rows, safe, scrub, strings, text } from './fields'
import { body, row, screen, type Page } from './page'

export function formatLog(line: string) {
  try {
    const raw = JSON.parse(line)
    if (!raw || typeof raw !== 'object') return safe(line, 4096)
    const scrubbed = scrub(raw)
    const data = record(scrubbed)
    const meta = record(data._meta)
    const description = parts(
      data.time ?? meta.date,
      meta.logLevelName ?? data.level,
      data.message ?? data.msg,
      ...Object.keys(data)
        .filter((k) => /^\d+$/.test(k))
        .map((k) => (typeof data[k] === 'object' ? JSON.stringify(data[k]) : data[k])),
    )
    return safe(description || JSON.stringify(scrubbed), 4096)
  } catch {
    return safe(line, 4096)
  }
}
function feed() {
  let file = '',
    epoch = '',
    cursor: number | undefined,
    lines: string[] = []
  return async (p: Page) => {
    if (p.wire.epoch !== epoch) {
      epoch = p.wire.epoch
      file = ''
      cursor = undefined
      lines = []
    }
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
  advanced(p)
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
            'Check channels',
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

// Keep the manual console on named diagnostic reads. The renderer cannot
// request methods, inject parameters or bypass a mutation's review flow.
function advanced(p: Page) {
  const reads = [
    ['diagnostics.lanes','Lanes'], ['diagnostics.stability','Stability'],
    ['last-heartbeat','Last heartbeat'], ['commands.list','Commands'],
    ['health','Health'], ['status','Status'], ['system.info','System information'],
  ].filter(([method]) => p.can(method))
  const inspect = (method:string, title:string) => screen(title, async (page)=>{
    const params = method === 'commands.list' ? {includeArgs:true} :
      method === 'diagnostics.stability' ? {limit:40} : method === 'health' ? {probe:false} : {}
    const data = await page.call(method, params)
    if (method === 'diagnostics.lanes') page.refreshAfter = 5000
    page.group('Response',[body(title,pretty(data))])
  })
  p.group('Diagnostics',[
    ...reads.filter(([method])=>!['health','status','system.info'].includes(method)).map(([method,title])=>row(title,method,p.link('View ' + title.toLowerCase(),inspect(method,title)))),
    !!reads.length && row('Manual RPC','Read-only diagnostic methods',p.link('Run diagnostic',v=>{
      const match = reads[Number(v.index)]
      if (!match) throw Error('Choose an available diagnostic.')
      return inspect(match[0],match[1])
    },[pick('index','Method',reads.map(([name],i)=>[String(i),name]))])),
    !!p.wire.recentEvents && row('Connection events','Most recent 100 events, without payloads.',
      p.link('Event log',screen('Event log',page=>{
        page.refreshAfter = 5000
        const entries = page.wire.recentEvents?.() ?? []
        page.group('Newest first', entries.length ? entries.map(e=>row(e.name,date(e.at))) : [row('No events on this connection.')])
      }))),
  ])
  p.group('Profiling', ([
    ['CPU profile','diagnostics.cpuProfile',{}],
    ['Heap profile','diagnostics.heapProfile',{durationMs:5000}],
    ['Heap snapshot','diagnostics.heapSnapshot',{reason:'hermes-hq-diagnostics'}],
  ] as const).map(([name,method,params])=>{
    const snapshot = method === 'diagnostics.heapSnapshot'
    const action = p.operation('Capture ' + name,method,[],snapshot ?
      'Write a memory snapshot on the gateway. It may contain private data and temporarily pause the gateway.' :
      'Profile the gateway for five seconds. This can slow active sessions.',params,{
        danger:snapshot, sensitive:true, timeout:45000,
        done:result=>({notice:'Capture complete.', next:screen(name,page=>page.group('Result',[
          body(name,snapshot ? parts(result.path,result.bytes) || 'Saved on gateway' : pretty(result)),
        ]))}),
      })
    return !!action && row(name,'',action)
  }))
  const actions = [
    p.operation('Set heartbeats','set-heartbeats',[toggle('enabled','Enable heartbeats')],
      'Change gateway heartbeat scheduling.',v=>({enabled:v.enabled==='true'})),
    p.operation('Send system event','system-event',[textField('text','Event text')],
      'Queue a system event on this gateway.',v=>({text:v.text,idempotencyKey:randomUUID()})),
    p.operation('Wake gateway','wake',[textField('text','Wake message'),pick('mode','When',['now','next-heartbeat'])],
      'Trigger a gateway wake with this message.',v=>({text:v.text,mode:v.mode})),
  ]
  if (actions.some(Boolean)) p.group('Gateway actions',[row('Scheduling and events','',...actions)])
}
