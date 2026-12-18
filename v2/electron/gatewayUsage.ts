import {record,string} from '../src/shared/identity'
import {maskSecrets} from '../src/shared/maskSecrets'
import type {GatewayHttp} from './gatewayHttp'

type Data = Record<string,unknown>
type Value = number | undefined
const number=(n:unknown): Value => typeof n==='number' && Number.isFinite(n) && n>=0 ? n : undefined
const count=(n:unknown): Value => Number.isSafeInteger(n) ? number(n) : undefined
const rows=(source:unknown)=>Array.isArray(source)?source.slice(0,800).map(record):[]
const sum=(values:Value[])=>values.length>0 && values.every(v=>v!==undefined)
  ? number(values.reduce<number>((total,n)=>total+n!,0)) : undefined
const tokens=(row:Data)=>(count(row.input_tokens)??0)+(count(row.output_tokens)??0)
const getDay=(value:unknown)=>{
  const day=string(value)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10)===day ? day : ''
}
function unique<T>(values:T[],key:(value:T)=>string) {
  const map=new Map<string,T>()
  for(const value of values) {
    const id=key(value)
    if(id && !map.has(id))map.set(id,value)
  }
  return [...map.values()]
}
function group<T,R>(values:T[],key:(value:T)=>string,combine:(key:string,items:T[])=>R) {
  const map=new Map<string,T[]>()
  for(const value of values) {
    const id=key(value)
    const list=map.get(id)
    if(list)list.push(value)
    else map.set(id,[value])
  }
  return [...map].map(([id,items])=>combine(id,items))
}
const label=(value:unknown)=>maskSecrets(string(value).trim().slice(0,180))
function read(profile:string,report:Data,days:number) {
  if ((report.period_days!=null && report.period_days!==days) ||
      (report.profile && report.profile!==profile) || (report.profile_name && report.profile_name!==profile) ||
      (!Array.isArray(report.daily) && !Object.keys(record(report.totals)).length))
    throw Error('Gateway usage is unavailable.')
  const daily=unique(rows(report.daily),r=>getDay(r.day)).map(r=>({
    day:string(r.day),input:count(r.input_tokens)??0,output:count(r.output_tokens)??0,
    tokens:tokens(r),sessions:count(r.sessions),cost:number(r.estimated_cost),
  }))
  const totals=record(report.totals)
  const empty=totals.total_sessions===0 && !daily.length ? 0 : undefined
  const input=count(totals.total_input)??sum(daily.map(r=>r.input))??empty
  const output=count(totals.total_output)??sum(daily.map(r=>r.output))??empty
  return {
    profile,daily,input,output,
    cacheRead:count(totals.cache_read_tokens)??count(totals.total_cache_read)??empty,
    cacheWrite:count(totals.cache_write_tokens)??count(totals.total_cache_write),
    tokens:count(totals.total_tokens)??(input===undefined&&output===undefined?undefined:(input??0)+(output??0)),
    sessions:count(totals.total_sessions)??sum(daily.map(r=>r.sessions)),
    cost:number(totals.total_estimated_cost)??sum(daily.map(r=>r.cost)),
    models:unique(rows(report.by_model),r=>label(r.model)).map(r=>({
      name:label(r.model),tokens:tokens(r),cost:number(r.estimated_cost),sessions:count(r.sessions),
    })),
    skills:unique(rows(record(report.skills).top_skills),r=>label(r.skill)).map(r=>({
      name:label(r.skill),uses:count(r.total_count)??(count(r.view_count)??0)+(count(r.manage_count)??0),
    })),
  }
}

// /api/analytics/usage is profile-scoped, even when profile is omitted.
// Limit concurrent requests and report successful Bots separately from missing
// ones. Never mix different gateway accounts, date ranges or replacement Bots.
export async function usage(http: GatewayHttp, days:number, owners: string[]=['default'], current=()=>true) {
  if (![7,30,90,365].includes(days)) throw Error('Choose a reporting period.')
  const profiles=[...new Set(owners)]
  const reports:ReturnType<typeof read>[]=[]
  let next=0
  const deadline=Date.now()+20000
  async function worker() {
    while(next<profiles.length && current()) {
      const remaining=deadline-Date.now()
      if(remaining<=0) return
      const profile=profiles[next++]
      try {
        const value=await http({profile,includeDefaultProfile:true,path:'/api/analytics/usage',
          query:{days:String(days)},timeout:Math.min(remaining,10000)})
        reports.push(read(profile,value,days))
      } catch {
        // Hosts may allow analytics for only a subset of the roster.
      }
    }
  }
  await Promise.all(Array.from({length:Math.min(3,profiles.length)},worker))
  if(!current()) throw Error('The list of Bots changed. Refresh usage to try again.')
  if(!reports.length)throw Error('Gateway usage is unavailable.')
  reports.sort((a,b)=>a.profile.localeCompare(b.profile))
  const daily=group(reports.flatMap(r=>r.daily),r=>r.day,(day,parts)=>({
    day,tokens:sum(parts.map(r=>r.tokens))??0,input:sum(parts.map(r=>r.input))??0,output:sum(parts.map(r=>r.output))??0,
    sessions:sum(parts.map(r=>r.sessions)),cost:sum(parts.map(r=>r.cost)),
  })).sort((a,b)=>a.day.localeCompare(b.day))
  const models=group(reports.flatMap(r=>r.models),r=>r.name,(name,parts)=>({
    name,tokens:sum(parts.map(r=>r.tokens))??0,sessions:sum(parts.map(r=>r.sessions)),cost:sum(parts.map(r=>r.cost)),
  })).sort((a,b)=>b.tokens-a.tokens||a.name.localeCompare(b.name))
  const skills=group(reports.flatMap(r=>r.skills),r=>r.name,(name,parts)=>({
    name,uses:sum(parts.map(r=>r.uses))??0,
  })).sort((a,b)=>b.uses-a.uses||a.name.localeCompare(b.name))
  return {
    days,totalBots:profiles.length, daily,models,skills,
    tokens:sum(reports.map(r=>r.tokens)),input:sum(reports.map(r=>r.input)), output:sum(reports.map(r=>r.output)),
    sessions:sum(reports.map(r=>r.sessions)),cost:sum(reports.map(r=>r.cost)),
    cacheRead:sum(reports.map(r=>r.cacheRead)),cacheWrite:sum(reports.map(r=>r.cacheWrite)),
    bots:reports.map(({profile,tokens,sessions,cost})=>({profile,tokens,sessions,cost})).sort((a,b)=>(b.tokens??0)-(a.tokens??0)),
  }
}
