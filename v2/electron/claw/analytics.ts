import {createHash,randomUUID} from 'node:crypto'
import {calendarDay,reportRanges,validDay,type ReportRequest} from '../../src/shared/clawAnalytics'
import {record,string} from '../../src/shared/identity'
import {ordinaryChat} from '../../src/shared/sessionVisibility'
import {at,label,rows,safe,strings,text,validKey,type Data} from './fields'
import type {ClawWire} from './page'
import {sessionOf,sessionSource} from './sessions'
import {messageText} from '../openClawText'

const limit=1000
const changed='The report changed. Refresh usage before inspecting this session.'
// OpenClaw 2026.10 marks all three sessions.usage reads advertise:false
// in its core method policy. They are served by the same operator.read
// usage handler as usage.cost. Keep this compatibility rule local to that
// family and respect the grant and any server-side refusal on each call.
function readable(wire:ClawWire,method:string) {
  const catalog=wire.supports(method)||(
    ['sessions.usage','sessions.usage.logs','sessions.usage.timeseries'].includes(method) &&
    wire.supports('usage.cost')&&wire.supports('sessions.list')&&wire.allows('read','usage.cost'))
  return catalog&&wire.allows('read',method)
}
const number=(n:unknown)=>typeof n==='number' && Number.isFinite(n) && n>=0?n:undefined
const count=(n:unknown)=>Number.isSafeInteger(n)?number(n):undefined
const sum=(items:(number|undefined)[])=>items.length && items.every(n=>n!==undefined)
  ? number(items.reduce<number>((n,v)=>n+v!,0)):undefined
const day=(d:unknown)=>validDay(d)?d:''
const clean=(item:unknown,length=192)=>safe(item,length).replace(/[\x00-\x1f\x7f]+/g,' ').trim()
const hash=(...values:string[])=>createHash('sha256').update(JSON.stringify(values)).digest('hex')
function stamp(value:unknown) {
  const n=typeof value==='string'?Date.parse(value):number(value)
  if(n==null||!Number.isFinite(n)||n<=0)return
  const ms=n<1e11?n*1000:n
  return Number.isFinite(new Date(ms).getTime())?ms:undefined
}

export function reportQuery(q:ReportRequest,now=new Date()):Data {
  if(!q||typeof q.profile!=='string'||!validKey(q.profile)||!reportRanges.some(([key])=>key===q.range)||
      typeof q.allAgents!=='boolean'||typeof q.historical!=='boolean'||typeof q.utc!=='boolean')
    throw Error('Choose a valid usage report.')
  const params:Data={
    ...(q.allAgents?{agentScope:'all'}:{agentId:q.profile}),
    ...(q.utc?{mode:'utc'}:{mode:'specific',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}),
  }
  if(q.range==='today') params.startDate=params.endDate=calendarDay(now,q.utc)
  else if(q.range==='custom') {
    if(!validDay(q.start)||!validDay(q.end)||q.start>q.end)throw Error('Choose valid dates in order.')
    params.startDate=q.start
    params.endDate=q.end
  } else params.range=q.range
  if(q.historical) params.groupBy='family'
  if(q.creator!==undefined) {
    if(typeof q.creator!=='string'||q.creator.trim()!==q.creator||!validKey(q.creator)||safe(q.creator)!==q.creator)
      throw Error('Choose a valid identity.')
    params.creatorKey=q.creator
  }
  return params
}

const usageAliases:Record<string,string>={
  inputTokens:'input',
  outputTokens:'output',
  tokens:'totalTokens',
  cost:'totalCost',
}
const usageKeys=['inputTokens','input','outputTokens','output','cacheRead','cacheWrite','tokens','totalTokens','cost','totalCost','messages','toolCalls','errors']
const moneyKeys=new Set(['cost','totalCost'])
function assignUsage(target:Data,source:Data) {
  for(const key of usageKeys) {
    const value=moneyKeys.has(key)?number(source[key]):count(source[key])
    if(value===undefined)continue
    target[usageAliases[key]??key]=value
  }
  return target
}

function amounts(d:Data) {
  const input=count(d.input??d.inputTokens),output=count(d.output??d.outputTokens)
  const cacheRead=count(d.cacheRead),cacheWrite=count(d.cacheWrite)
  const values=[input,output,cacheRead,cacheWrite].filter((n): n is number=>n!==undefined)
  const tokens=count(d.totalTokens)??count(d.tokens)??sum(values)
  return {input,output,cacheRead,cacheWrite,tokens,cost:number(d.totalCost??d.cost)}
}

// Cost and activity have different sparseness. Join once by calendar date.
// A missing cost must not suppress a date or replace its usage with zero.
function usageDays(data:Data,agg:Data,charges?:Data) {
  const days=new Map<string,Data>()
  for(const source of [agg.daily,agg.costDaily,data.costDaily,charges?.daily]) {
    if(!Array.isArray(source))continue
    for(const item of source.slice(0,10000)) {
      const entry=record(item)
      const date=day(entry.date)
      if(!date)continue
      const prev=days.get(date)??{}
      days.set(date,assignUsage(prev,entry))
    }
  }
  return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([date,d])=>({
    date,...amounts(d),messages:count(d.messages),toolCalls:count(d.toolCalls),errors:count(d.errors),
  }))
}

function ranking(source:unknown,field:string) {
  return rows(source).flatMap(d=>{
    const name=clean(d[field])
    if(!name)return []
    const n={...d,...record(d.totals)}
    const provider=field==='model'?clean(d.provider):''
    return [{name:provider?provider+' · '+name:name,...amounts(n),count:count(n.count)??count(n.sessionCount)}]
  })
}

function modelRanking(agg:Data){
  const current=ranking(agg.byModel,'model')
  if(current.length)return current
  // Older servers send only per-day rows. Retain the provider in the key so
  // equal model names from different providers do not collapse together.
  const groups=new Map<string,ReturnType<typeof ranking>>()
  for(const row of ranking(agg.modelDaily,'model')){
    const group=groups.get(row.name)??[]
    group.push(row)
    groups.set(row.name,group)
  }
  return [...groups].map(([name,rows])=>{
    const totals={...rows[0],name}
    for(const k of ['input','output','cacheRead','cacheWrite','tokens','cost','count'] as const)
      totals[k]=sum(rows.map(d=>d[k]))
    return totals
  })
}

function identities(source:unknown) {
  return rows(source).flatMap(d=>{
    const key=string(d.key)
    if(!validKey(key)||key!==safe(key))return []
    const name=clean(label(record(d.actor),'label','name','id'))||(!key.startsWith('[')?clean(key):'Unknown identity')
    return [{name,key,...amounts(record(d.totals)),count:count(d.sessionCount)}]
  })
}

function contextTokens(value:unknown) {
  const prompt=count(at(value,'systemPrompt','chars'))
  if(prompt==null)return
  const tools=(count(at(value,'tools','listChars'))??0)+(count(at(value,'tools','schemaChars'))??0)
  const skills=count(at(value,'skills','promptChars'))??0
  const files=rows(at(value,'injectedWorkspaceFiles')).reduce((s,f)=>
    s+(f.injectionStatus==='native_unverified'?0:count(f.injectedChars)??0),0)
  return [prompt,skills,tools,files].reduce((n,v)=>n+Math.round(v/4),0)
}

type Link={key:string;agentId:string;ordinary:boolean;sessionId:string}
type Receipt={epoch:string;profile:string;links:Map<string,Link>}

function parseSession(row:Data,request:ReportRequest,links:Receipt['links']) {
  const key=string(row.key)
  const agent=string(row.agentId)||/^agent:([^:]+):/.exec(key)?.[1]||(!request.allAgents?request.profile:'')
  if(!agent||!validKey(agent)||safe(agent)!==agent||!validKey(key)||safe(key)!==key)return
  if(!request.allAgents&&request.profile!==agent || key.startsWith('agent:')&&!sessionOf(key,agent))
    throw Error('A session belongs to a different agent. Refresh the report.')
  if(request.creator&&row.creatorKey&&row.creatorKey!==request.creator)
    throw Error('The selected identity changed. Refresh the report.')
  const sessionId=string(row.currentSessionId)||string(row.sessionId)
  const id=hash(agent,key,sessionId)
  const computing=row.computing===true
  const u=computing?{}:record(row.usage)
  const days=new Set([...strings(u.activityDates).slice(0,10000),...rows(u.dailyBreakdown).map(r=>day(r.date)),
    ...rows(u.dailyMessageCounts).map(r=>day(r.date))].filter(validDay))
  const ordinary=ordinaryChat({source:sessionSource(row,key),id:key})
  if(sessionOf(key,agent)&&!computing)links.set(id,{key,agentId:agent,ordinary,sessionId})
  const prefix='agent:'+agent+':'
  return {
    id,key,agent,computing,inspectable:links.has(id),
    label:clean(row.label)||clean(key.startsWith(prefix)?key.slice(prefix.length):key)||clean(key),
    model:clean(row.model??row.modelOverride),provider:clean(row.modelProvider??row.providerOverride),channel:clean(row.channel),
    ...amounts(u),messages:count(at(u,'messageCounts','total')),errors:count(at(u,'messageCounts','errors')),
    toolCalls:count(at(u,'toolUsage','totalCalls')),tools:rows(at(u,'toolUsage','tools')).map(t=>clean(t.name)).filter(Boolean),
    days:[...days].sort(),recent:stamp(u.lastActivity)??stamp(row.updatedAt),first:stamp(u.firstActivity),
    duration:number(u.durationMs),contextTokens:contextTokens(row.contextWeight),weight:number(row.contextWeight),
    historical:count(row.historicalInstanceCount),
  }
}

function normalize(request:ReportRequest,data:Data,charges:Data|undefined,links:Receipt['links']) {
  for(const value of [data,charges]) {
    if(!value)continue
    if((value.agentId && (request.allAgents||value.agentId!==request.profile))||
      (!request.allAgents&&value.agentScope==='all')||
      (value.creatorKey&&value.creatorKey!==request.creator))
      throw Error('This report belongs to another selection.')
    if(request.range==='custom'&&((value.startDate&&value.startDate!==request.start)||(value.endDate&&value.endDate!==request.end)))
      throw Error('This report covers different dates.')
  }
  const seen=new Set<string>()
  const raw=rows(data.sessions)
  const sessions=raw.flatMap(d=>{
    const row=parseSession(d,request,links)
    if(!row||seen.has(row.id))return []
    seen.add(row.id)
    return [row]
  })
  const agg=record(data.aggregates)
  const messages=record(agg.messages), tools=record(agg.tools), latency=record(agg.latency)
  const cache=record(data.cacheStatus??agg.cacheStatus)
  const daily=usageDays(data,agg,charges)
  const totals=amounts(assignUsage(assignUsage({},record(data.totals)),record(charges?.totals)))
  for(const k of ['input','output','cacheRead','cacheWrite','tokens','cost'] as const)
    totals[k]??=sum(daily.map(d=>d[k]))
  const creators=identities(agg.byCreator)
  const options=identities(data.creatorOptions)
  const fullCount=count(agg.sessionCount)??count(data.sessionCount)
  const timed=sessions.filter(s=>s.duration&&s.tokens!=null)
  const minutes=timed.reduce((total,s)=>total+s.duration!,0)/60000
  return {
    start:day(data.startDate) || day(charges?.startDate),end:day(data.endDate)||day(charges?.endDate),
    totals,daily,sessions,sessionCount:fullCount??(Array.isArray(data.sessions)?sessions.length:undefined),
    limited:raw.length>=limit||!!fullCount&&fullCount>raw.length,omitted:sessions.length!==raw.length,
    pending:['partial','warming','paused','stale'].includes(text(cache.status))||!!count(cache.pendingFiles)||
      cache.stale===true||cache.paused===true||cache.warming===true||sessions.some(s=>s.computing),
    tokensPerMinute:minutes?Math.round(timed.reduce((total,s)=>total+s.tokens!,0)/minutes):undefined,
    messages:count(messages.total)??sum(daily.map(d=>d.messages)),user:count(messages.user),assistant:count(messages.assistant),
    errors:count(messages.errors)??sum(daily.map(d=>d.errors)),avgMs:number(latency.avgMs),p95Ms:number(latency.p95Ms),
    toolCalls:count(tools.totalCalls)??count(messages.toolCalls)??sum(daily.map(d=>d.toolCalls)),
    uniqueTools:count(tools.uniqueTools),tools:ranking(tools.tools,'name'),creators,
    identities:(options.length?options:creators).map(({key,name})=>({key,name})),
    agents:ranking(agg.byAgent,'agentId'),models:modelRanking(agg),
    channels:ranking(agg.byChannel,'channel'),providers:ranking(agg.byProvider,'provider'),
  }
}

export class ClawAnalytics {
  private reports=new Map<string,Receipt>()
  clear(){this.reports.clear()}
  async read(wire:ClawWire,q:ReportRequest) {
    const params=reportQuery(q)
    if(!wire.valid())throw Error(changed)
    async function read(method:string,params:Data) {
      if(!readable(wire,method))return
      try {
        return await wire.request(method,params,30000)
      } catch {
        return undefined
      }
    }
    // usage.cost is deliberately broader on gateways with creator or family filters.
    // Never substitute that broader result for a filtered sessions.usage report.
    const [data,charges]=await Promise.all([
      read('sessions.usage',{...params,limit,includeContextWeight:true}),
      q.creator||q.historical?undefined:read('usage.cost',params),
    ])
    if(!wire.valid())throw Error(changed)
    if(!data&&!charges)throw Error('OpenClaw could not load this report. Check the selected dates and gateway permissions.')
    const receipt:Receipt={epoch:wire.epoch,profile:q.profile,links:new Map()}
    const result=normalize(q,data??{},charges,receipt.links)
    const token=randomUUID()
    this.reports.set(token,receipt)
    if(this.reports.size>8)this.reports.delete(this.reports.keys().next().value!)
    return {...result,token,costOnly:!data}
  }

  async detail(wire:ClawWire,q:{profile:string;token:string;id:string}) {
    const receipt=this.reports.get(q.token)
    const target=receipt?.links.get(q.id)
    if(!receipt||!target||receipt.profile!==q.profile||receipt.epoch!==wire.epoch||!wire.valid())throw Error(changed)
    const {key,agentId,ordinary}=target
    async function read(method:string) {
      if(!readable(wire,method))return
      try {
        return await wire.request(method,{key,agentId,...(method.endsWith('.logs')?{limit:50}:{})},20000)
      } catch {return undefined}
    }
    const [series,history]=await Promise.all([
      read('sessions.usage.timeseries'), ordinary?read('sessions.usage.logs'):undefined,
    ])
    if(!wire.valid()||this.reports.get(q.token)!==receipt)throw Error(changed)
    for(const value of [series,history]) {
      if(value&&((value.key&&value.key!==key)||(value.sessionKey&&value.sessionKey!==key)||(value.agentId&&value.agentId!==agentId)||
        (value.sessionId&&target.sessionId&&value.sessionId!==target.sessionId)))throw Error(changed)
    }
    if(!series&&!history)throw Error('Session usage is unavailable. Refresh the report or check gateway permissions.')
    let cumulative=0
    const turns=rows(series?.points).map((d,i)=>{
      const {tokens,cost}=amounts(d)
      cumulative=count(d.cumulativeTokens)??cumulative+(tokens??0)
      return {turn:i+1,tokens,cost,cumulativeTokens:cumulative}
    })
    const logs=rows(history?.logs).slice(-50).flatMap(d=>{
      const role=text(d.role)
      if(!['user','assistant'].includes(role)||d.hidden===true||d.internal===true||record(d.__openclaw).silentTurnActivity===true)return []
      const content=safe(messageText(d,role==='user'),16000)
      return content?[{role,content,tokens:count(d.tokens),cost:number(d.cost)}]:[]
    })
    return {turns,logs,hasSeries:!!series,hasLogs:!!history,limited:Array.isArray(series?.points)&&series.points.length>turns.length}
  }
}
