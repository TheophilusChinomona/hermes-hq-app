import type { ActiveSubagent } from '../../vendor/hermes/gateway-contract.generated'
import { record, string } from './identity'

export const gatewayTools = ['spawn-tree', 'star-map', 'import-sessions', 'marketplace', 'connect-apps', 'connectors', 'composio', 'plugin-page.hermes-hq-gbrain'] as const
export type GatewayTool = (typeof gatewayTools)[number]
export function isGatewayTool(id: string): id is GatewayTool {
  return gatewayTools.some((key) => key === id)
}
export function spawnRows(active: ActiveSubagent[]) {
  const records = new Map<string, ActiveSubagent>()
  for (const row of active)
    if (row?.subagent_id && !records.has(row.subagent_id)) records.set(row.subagent_id, row)
  const children = new Map<string, string[]>()
  const roots: string[] = []
  for (const [id, r] of records) {
    const parent = r.parent_id && records.get(r.parent_id)
    if (
      !parent ||
      parent === r ||
      (r.owner_agent_session_id &&
        parent.owner_agent_session_id &&
        r.owner_agent_session_id !== parent.owner_agent_session_id)
    )
      roots.push(id)
    else {
      const list = children.get(parent.subagent_id) ?? []
      list.push(id)
      children.set(parent.subagent_id, list)
    }
  }
  const seen = new Set<string>()
  const result: { row: ActiveSubagent; depth: number; owner: string }[] = []
  // Use an explicit stack so an invalid parent cycle or very deep tree is bounded.
  for (const root of [...roots, ...records.keys()]) {
    const pending = [{ id: root, depth: 0, owner: '' }]
    while (pending.length) {
      const next = pending.pop()!
      if (seen.has(next.id)) continue
      seen.add(next.id)
      const row = records.get(next.id)!
      const owner = row.owner_agent_session_id || next.owner
      result.push({ row, depth: next.depth, owner })
      for (const id of [...(children.get(next.id) ?? [])].reverse())
        pending.push({ id, depth: next.depth + 1, owner })
    }
  }
  return result
}
export function learningGraph(raw: Record<string, unknown>) {
  if (!Array.isArray(raw.nodes)) throw Error('This gateway could not load the Star Map.')
  const seen = new Set<string>()
  const nodes = raw.nodes.flatMap((value) => {
    const node = record(value),
      id = string(node.id)
    if (!id || seen.has(id)) return []
    seen.add(id)
    return [
      {
        id,
        label: string(node.label) || id,
        kind: node.kind === 'memory' ? 'Memory' : 'Skill',
        category: string(node.category),
        pinned: typeof node.pinned === 'number' ? node.pinned !== 0 :
          node.pinned === true || /^(true|1|yes)$/i.test(string(node.pinned)),
        uses: Math.max(0, Number(node.useCount) || 0),
        state: string(node.state) || 'active',
        createdBy: string(node.createdBy),
        profile: node.kind === 'memory' && node.memorySource === 'profile',
      },
    ]
  })
  const pairs = new Set<string>()
  const edges = (Array.isArray(raw.edges) ? raw.edges : []).flatMap((value) => {
    const r = record(value),
      a = string(r.source),
      b = string(r.target)
    const key = JSON.stringify([a, b].sort())
    if (!seen.has(a) || !seen.has(b) || a === b || pairs.has(key)) return []
    pairs.add(key)
    return [{ a, b }]
  })
  const memory = (Array.isArray(raw.memory) ? raw.memory : [])
    .map((value) => {
      const r = record(value)
      return { title: string(r.title), body: string(r.body), source: string(r.source) }
    })
    .filter((item) => item.title || item.body)
  return { nodes, edges, memory }
}

/** Used ran at least once. Learned is a skill Hermes wrote itself or was taught with /learn. Memories are neither. */
export type StarFilter = '' | 'used' | 'learned'
export const starShown = (node: { kind: string; uses: number; createdBy: string }, filter: StarFilter) => filter === 'used' ? node.uses > 0
  : filter !== 'learned' || (node.kind === 'Skill' && (node.createdBy === 'agent' || node.createdBy === 'learn'))
export const starTitle = (raw: string) => raw.split(/[-_ /]+/).filter(Boolean)
  .map((word) => /\p{Lu}/u.test(word) ? word : word[0].toUpperCase() + word.slice(1)).join(' ') || 'General'
/** Who made it, as the app says it. Empty when the gateway doesn't say. */
export function createdByWord(by: string) {
  switch (by) {
    case '': return ''
    case 'agent': return 'Hermes'
    case 'learn': return 'Taught by You'
    case 'user': return 'You'
    case 'memory': return 'Memory'
    default: return starTitle(by)
  }
}
export const usedLine = (count: number) => count <= 0 ? 'Not used yet' : count === 1 ? 'Used 1 time' : 'Used %@ times'

// Toolsets that belong to an app or an experiment. The iPhone app leaves them out of All Tools too.
const ownSwitch=new Set(['discord','discord_admin','yuanbao','context_engine','moa'])
export const bulkToolsets=<T extends {name:string}>(list:T[])=>list.filter(t=>!ownSwitch.has(t.name))
export const toolSortKey='capabilities.tools.sort'
export type ToolStats={name:string;tools:{tool:string;calls:number}[]}
export function sortedToolsets<T extends {name:string;label?:string;description?:string}>(list:T[],stats:ToolStats[],choice:unknown,query:string){
  const byName=new Map(stats.map(r=>[r.name,r.tools]))
  const mode=stats.length&&choice!=='name'?(choice==='least'?'least':'most'):'name'
  const compare=(a:string,b:string)=>a.localeCompare(b,undefined,{sensitivity:'base',numeric:true})
  const order=(a:{name:string;calls?:number},b:{name:string;calls?:number})=>{
    if(mode!=='name'&&a.calls!==b.calls){
      if(a.calls===undefined)return 1
      if(b.calls===undefined)return -1
      return (a.calls-b.calls)*(mode==='least'?1:-1)
    }
    return compare(a.name,b.name)
  }
  const term=query.toLocaleLowerCase().trim()
  return list.flatMap(item=>{
    const tools=byName.get(item.name)?.map(t=>({name:t.tool,calls:t.calls})).sort(order)
    if(![item.name,item.label,item.description,...(tools?.map(t=>t.name)??[])].some(value=>value?.toLocaleLowerCase().includes(term)))return []
    return [{item,name:item.label||item.name,tools,calls:tools?.reduce((total,t)=>total+t.calls,0)}]
  }).sort(order)
}
