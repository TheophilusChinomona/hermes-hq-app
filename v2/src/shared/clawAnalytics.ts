import {replyCSV} from './replyTable'

export const reportRanges = [
  ['today','Today'],['7d','Last 7 days'],['30d','Last 30 days'],['90d','Last 90 days'],
  ['1y','Last year'],['all','All time'],['custom','Custom dates'],
] as const

export type ReportRequest = {
  profile: string
  allAgents: boolean
  range: typeof reportRanges[number][0]
  start?: string
  end?: string
  utc: boolean
  historical: boolean
  creator?: string
}

export function calendarDay(date: Date, utc: boolean) {
  if (utc) return date.toISOString().slice(0,10)
  return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-')
}

export function validDay(day: unknown): day is string {
  return typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0,10)===day
}

export type Analytics = Awaited<ReturnType<import('../../electron/claw/analytics').ClawAnalytics['read']>>
export type ReportSession = Analytics['sessions'][number]
export type SessionDetail = Awaited<ReturnType<import('../../electron/claw/analytics').ClawAnalytics['detail']>>
export type SessionCriteria = {
  search: string
  day: string
  channel: string
  provider: string
  model: string
  tool: string
  list: 'recent'|'pinned'|'viewed'
  sort: 'recent'|'tokens'|'cost'|'messages'|'errors'
  ascending: boolean
}

export const noCriteria:SessionCriteria = {
  search:'', day:'', channel:'', provider:'', model:'', tool:'', list:'recent',sort:'recent',ascending:false,
}

function matches(item:ReportSession,term:string) {
  const index=term.indexOf(':')
  const field=index>0 ? term.slice(0,index) : ''
  const value=index>0 ? term.slice(index+1) : term
  const match=(raw:string, pattern=value)=>{
    if(!raw)return false
    const text=raw.toLowerCase()
    if(pattern.startsWith('*')&&pattern.endsWith('*'))return text.includes(pattern.slice(1,-1))
    if(pattern.endsWith('*'))return text.startsWith(pattern.slice(0,-1))
    if(pattern.startsWith('*'))return text.endsWith(pattern.slice(1))
    return text.includes(pattern)
  }
  switch (field) {
    case 'key':case 'agent':case 'model':case 'provider':case 'channel':return match(item[field])
    case 'tool':return item.tools.some(tool=>match(tool))
    case 'has':return value==='errors'&&(item.errors??0)>0
    case 'mintokens':return /^\d+$/.test(value)&&item.tokens!==undefined&&item.tokens>=Number(value)
    default:return match(item.label,term)||match(item.key,term)
  }
}

export function filterSessions(sessions:ReportSession[],criteria:SessionCriteria,
  pins:string[],viewed:string[],utc:boolean) {
  const words=criteria.search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const order=new Map(viewed.map((id,i)=>[id,i]))
  const pinned=new Set(pins)
  const {channel,provider,model,tool,day,sort,list,ascending}=criteria
  return sessions.filter(r=>
    (list!=='pinned'||pinned.has(r.id)) && (list!=='viewed'||order.has(r.id)) &&
    (!channel||r.channel===channel)&&(!provider||r.provider===provider)&&(!model||r.model===model)&&
    (!tool||r.tools.includes(tool))&&
    (!day||(r.days.length?r.days.includes(day):r.recent&&calendarDay(new Date(r.recent),utc)===day))&&
    words.every(word=>matches(r,word))
  ).sort((a,b)=>{
    if(list==='viewed'&&sort==='recent'&&!ascending) return order.get(a.id)!-order.get(b.id)!
    const left=a[sort], right=b[sort]
    if(left===right)return a.label.localeCompare(b.label)
    if(left==null||right==null)return left==null ? 1 : -1
    return ascending ? left-right : right-left
  })
}

export function activityByTime(sessions:ReportSession[],utc:boolean) {
  const weekdays=Array<number>(7).fill(0),hours=Array<number>(24).fill(0),errors=Array<number>(24).fill(0)
  for(const session of sessions) {
    if(!session.recent||session.computing)continue
    const date=new Date(session.recent)
    const weekday=utc?date.getUTCDay():date.getDay()
    const hour=utc?date.getUTCHours():date.getHours()
    weekdays[weekday]+=session.tokens??0
    hours[hour]+=session.tokens??0
    errors[hour]+=session.errors??0
  }
  return {weekdays,hours,errors}
}

const cell=(value?:number)=>value===undefined?'':String(value)
export function dailyCSV(report:Analytics) {
  return replyCSV([
    ['date','input','output','cacheRead','cacheWrite','totalTokens','totalCost','messages','toolCalls','errors'],
    ...report.daily.map(d=>[d.date,...[d.input,d.output,d.cacheRead,d.cacheWrite,d.tokens,d.cost,d.messages,d.toolCalls,d.errors].map(cell)]),
  ])
}

export function sessionsCSV(sessions:ReportSession[]) {
  return replyCSV([
    ['key','label','agent','channel','provider','model','totalTokens','totalCost','messages','errors'],
    ...sessions.map(s=>[s.key,s.label,s.agent,s.channel,s.provider,s.model,...[s.tokens,s.cost,s.messages,s.errors].map(cell)]),
  ])
}

export function reportJSON(report:Analytics,sessions:ReportSession[]) {
  const {tokens:totalTokens,cost:totalCost,...totals}=report.totals
  return JSON.stringify({
    startDate:report.start,endDate:report.end,totals:{...totals,totalTokens,totalCost},
    sessionCount:report.sessionCount,exportedSessions:sessions.length,partial:report.pending||report.limited||report.omitted||report.costOnly,
    daily:report.daily.map(({tokens,cost,...d})=>({...d,totalTokens:tokens,totalCost:cost})),
    sessions:sessions.map(s=>({key:s.key,label:s.label,agentId:s.agent,channel:s.channel,provider:s.provider,
      model:s.model,computing:s.computing,totalTokens:s.tokens,totalCost:s.cost,messages:s.messages,errors:s.errors})),
  },null,2)
}

export function detailJSON(session:ReportSession,detail:SessionDetail) {
  return JSON.stringify({key:session.key,label:session.label,totalTokens:session.tokens,totalCost:session.cost,
    turns:detail.turns,logs:detail.logs},null,2)
}
