import { randomUUID } from 'node:crypto'
import { record } from '../../src/shared/identity'
import { size, ours, pick, toggle, textField, date, label, parts, pretty, rows, safe, scrub } from './fields'
import { body, folded, row, screen, type Page } from './page'
import { eventLog, gatewayLog } from './logs'
import { manualCall } from './manualCall'
import { captured } from './profileCapture'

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
export async function diagnostics(p: Page) {
  advanced(p)
  if (p.can('logs.tail'))
    p.group('Logs', [
      ours(row(
        'Follow gateway logs',
        'Read the newest lines, filter them by level and save them to a file.',
        p.link('Follow logs', () => screen('Live logs', gatewayLog())),
      )),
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
        !!status.channelSummary && folded('Channels', pretty(status.channelSummary)),
        folded('Gateway details', pretty(status)),
      ])
    })
  if (p.can('health'))
    await p.part('Health', async () => {
      const health = await p.call('health', { probe: false })
      p.group('Health', [
        folded(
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
    if (system) p.group('System information', [folded('Gateway host', pretty(system))])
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

const about: Record<string, string> = {
  'diagnostics.lanes': 'What is running now and what waits its turn.',
  'diagnostics.stability': 'Recent restarts, slow moments and errors.',
  'last-heartbeat': 'When agents last checked in by themselves.',
  'commands.list': 'Every slash command this gateway offers.',
}
// The named checks need no parameters and change nothing. Any other goes through
// review, management access and approval on this Mac, and HQ's own refusals still apply.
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
    ...reads.filter(([method])=>!['health','status','system.info'].includes(method)).map(([method,title])=>row(title,about[method],p.link('View ' + title.toLowerCase(),inspect(method,title)))),
    manualCall(p,reads,inspect),
    !!p.wire.recentEvents && ours(row('Connection events','Latest gateway events.',
      p.link('Event log',screen('Event log',eventLog)))),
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
        done:result=>snapshot ? {notice:'Capture complete.', next:screen(name,page=>page.group('Result',[
          body(name,parts(result.path,size(result.bytes)) || 'Saved on gateway'),
        ]))} : captured(name,method,result),
      })
    return !!action && row(name,snapshot ? 'What is in the gateway’s memory now.' : 'Five seconds of what the gateway spends its time on.',action)
  }))
  const actions = [
    p.operation('Set heartbeats','set-heartbeats',[toggle('enabled','Enable heartbeats')],
      'Change gateway heartbeat scheduling.',v=>({enabled:v.enabled==='true'})),
    p.operation('Send system event','system-event',[textField('text','Event text')],
      'Queue a system event on this gateway.',v=>({text:v.text,idempotencyKey:randomUUID()})),
    p.operation('Wake gateway','wake',[textField('text','Wake message'),pick('mode','When',['now','next-heartbeat'])],
      'Trigger a gateway wake with this message.',v=>({text:v.text,mode:v.mode})),
  ]
  if (actions.some(Boolean)) p.group('Gateway actions',[row('Scheduling and events','For testing how agents wake up and react.',...actions)])
}
