import { label, parts, rows, safe, text } from './fields'
import { row, type Page } from './page'
import { report } from './report'
import { clientCapabilities } from '../openClawTransport'

export async function about(p: Page) {
  const [identity, runtime, system] = await Promise.all(
    ['gateway.identity.get', 'status', 'system.info'].map(method => p.optional(method).catch(()=>undefined)),
  )
  const scopes = p.wire.scopes?.filter(s=>/^operator\.[a-z.]+$/.test(s)).sort()
  const summary = [
    ['OpenClaw', runtime && label(runtime,'runtimeVersion','version')],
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

export async function status(p: Page) {
  p.refreshAfter = 5000
  await p.part('Health',async()=>{
    const start = performance.now()
    const data = await p.optional('health',{probe:false})
    if (!data) return
    p.group('Gateway', [
      row(data.ok === true ? 'Healthy' : 'Check gateway', parts(data.version,'Refreshes every 5 seconds')),
      ...sample(p,'Round trip (ms)',Math.round(performance.now()-start)),
      ...rows(data.agents).map(a=>row(label(a,'name','agentId'), a.isDefault ? 'Default agent' : '')),
    ])
  })
  await p.part('Activity',async()=>{
    const lanes = await p.optional('diagnostics.lanes')
    if (lanes) p.group('Activity',[
      ...sample(p,'Active tasks',lanes.activeTasks),
      ...sample(p,'Queued',lanes.totalQueued),
    ])
  })
  await about(p)
}
