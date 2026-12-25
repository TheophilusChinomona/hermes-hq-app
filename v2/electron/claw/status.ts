import { label, parts, rows, safe, text } from './fields'
import type { ClawRow } from '../../src/shared/clawTools'
import { row, type Page } from './page'
import { needRow, needs, nextJobs } from './attention'
import { report } from './report'
import { clientCapabilities } from '../openClawTransport'
import { activity, channelSummary, connection, host, warnings, type Reads } from './vitals'
import { openClawLimits } from '../clawSections'

export async function about(p: Page, reads?: Reads) {
  const optional = (method: string) => p.optional(method).catch(() => undefined)
  const [identity, status, system] = await Promise.all([
    optional('gateway.identity.get'), reads ? reads.status : optional('status'), reads ? reads.system : optional('system.info'),
  ])
  const scopes = p.wire.scopes?.filter(s=>/^operator\.[a-z.]+$/.test(s)).sort()
  const summary = [
    ...connection(p, { ...reads, status, system }),
    ['OpenClaw', status && label(status,'runtimeVersion','version')],
    ['OS', system && label(system,'osLabel','platform')],
    ['Node', text(system?.nodeVersion)],
    ['Granted scopes', scopes?.join(', ')],
    ['Client capabilities', clientCapabilities.join(', ')],
  ].filter(([,value])=>value).map(([key,value])=>[key || '',safe(value,512)])
  p.group('Connection details', [
    !!identity?.deviceId && row('Gateway ID', text(identity.deviceId)),
    ...summary.map(([key,value])=>row(key,value)),
    {...row('Copy diagnostics', 'Includes versions, scopes and client capabilities.'),
      diagnostics:summary.map(pair=>pair.join(' · ')).join('\n')},
  ])
}

function sample(p: Page, name: string, value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return []
  const points = [...(p.samples.get(name) ?? []), {label:new Date().toLocaleTimeString(),value}].slice(-36)
  p.samples.set(name,points)
  return report(p,{type:'chart',style:'line',title:name + ' · ' + value,points})
}

// Health refreshes every five seconds. Ask what needs a person less often. A
// new visit starts with new samples, so coming back always reads it again.
const recent = new WeakMap<object, { at: number; waiting: ClawRow[]; jobs: ClawRow[]; limits: ClawRow[] }>()
/** What is left of each plan, as the sidebar's usage reads it. A gateway that keeps no limits adds nothing. */
async function planLimits(p: Page): Promise<ClawRow[]> {
  const data = await p.optional('usage.status')
  return !data ? [] : openClawLimits(data).groups.flatMap((plan) => plan.windows.map((window) => ({
    ...row(plan.name + ' · ' + window.label), allowanceLeft: window.left,
  })))
}
async function glance(p: Page) {
  const old = recent.get(p.samples)
  if (old && Date.now() - old.at < 30000) return old
  const [waiting, jobs, limits] = await Promise.all([
    needs(p).then((list) => list.map(needRow)).catch(() => []),
    nextJobs(p).catch(() => []),
    planLimits(p).catch(() => []),
  ])
  const next = { at: Date.now(), waiting, jobs, limits }
  recent.set(p.samples, next)
  return next
}
export async function status(p: Page) {
  p.refreshAfter = 5000
  const reads: Reads = {}
  const read = (key: keyof Reads, method: string, params = {}) =>
    p.part(key === 'system' ? 'System information' : 'Status', async () => { reads[key] = await p.optional(method, params) })
  const [{ waiting, jobs, limits }] = await Promise.all([
    glance(p), read('status', 'status', { includeChannelSummary: true }), read('system', 'system.info'),
  ])
  let details: ClawRow[] = []
  await p.part('Health',async()=>{
    if (!p.can('health')) return
    // Check also asks each connected channel, once. The five-second reads don't.
    const probe = p.visit.get('probe') === true
    p.visit.delete('probe')
    const start = performance.now()
    const check = p.here('Check', () => p.visit.set('probe', true), 'Ask the gateway to check its channels now.')
    const data = await p.call('health',{probe},'read',probe ? 25000 : 20000).catch((error: unknown) => {
      p.group('Gateway', [{...row('Unavailable', 'Refreshes every 5 seconds', check), tone:'bad'}])
      throw error
    })
    reads.health = data
    p.group('Gateway', [
      {
        ...row(data.ok === true ? 'Healthy' : 'Check gateway', parts(data.version,'Refreshes every 5 seconds'), check),
        tone: data.ok === true ? 'good' : 'bad',
      },
    ])
    details = [
      ...(probe ? [] : sample(p,'Round trip (ms)',Math.round(performance.now()-start))),
      ...rows(data.agents).map(a=>row(label(a,'name','agentId'), a.isDefault ? 'Default agent' : '')),
    ]
  })
  warnings(p, reads.status)
  // Everything that answers "is it all right?" comes before the measurements.
  p.group('Needs you', waiting.length ? waiting : [{ ...row('Nothing needs you'), tone: 'good' }])
  p.group('Next jobs', jobs)
  p.group('Plan limits', limits)
  activity(p, reads)
  host(p, reads.system)
  p.group('Connection', details)
  await p.part('Activity',async()=>{
    const lanes = await p.optional('diagnostics.lanes')
    if (lanes) p.group('Activity',[
      ...sample(p,'Active tasks',lanes.activeTasks),
      ...sample(p,'Queued',lanes.totalQueued),
    ])
  })
  channelSummary(p, reads.status)
  await about(p, reads)
}
