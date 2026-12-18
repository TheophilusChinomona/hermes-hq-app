import {useEffect,useState} from 'react'
import {Pin,PinOff,RefreshCw} from 'lucide-react'
import {useHQ} from '../../store'
import {maskSecrets} from '../../shared/maskSecrets'
import {record,string} from '../../shared/identity'
import {calendarDay,reportRanges,noCriteria,filterSessions,reportJSON,dailyCSV,sessionsCSV,validDay,
  type ReportRequest,type Analytics,type SessionCriteria} from '../../shared/clawAnalytics'
import {Button,Feedback,Select,Section,Row,Toggle,useResource} from '../ui'
import {ProviderDetails} from '../UsageMeter'
import {units,amount,compact,money,date} from './UsageChart'
import {UsageSessions,UsageExport} from './ClawUsageSessions'
import {UsageActivity,UsageDaily,UsageRankings} from './ClawUsageViews'
import './clawUsage.css'

const tabs=['Daily','Sessions','Breakdown','Activity','Limits'] as const
type Tab=typeof tabs[number]
type View={query:ReportRequest;criteria:SessionCriteria;tab:Tab;pinned:boolean;cost:boolean}

function initialView(key:string,profile:string):View {
  const defaults:View={query:{profile,allAgents:false,range:'30d',utc:false,historical:false},criteria:noCriteria,
    tab:'Daily',pinned:false,cost:false}
  try {
    const raw=record(JSON.parse(localStorage.getItem(key)||'{}'))
    const q=record(raw.query),f=record(raw.criteria)
    const range=reportRanges.find(([id])=>id===q.range)?.[0]
    if(!range||!string(q.profile)||!raw.pinned)return defaults
    const query:ReportRequest={range,profile:string(q.profile),allAgents:q.allAgents===true,utc:q.utc===true,
      historical:q.historical===true,creator:string(q.creator)||undefined}
    if(range==='custom'){
      if(!validDay(q.start)||!validDay(q.end)||q.start>q.end)return defaults
      query.start=q.start
      query.end=q.end
    }
    const criteria:SessionCriteria={...noCriteria,search:string(f.search).slice(0,500),
      channel:string(f.channel),tool:string(f.tool),provider:string(f.provider),model:string(f.model),
      list:f.list==='pinned'||f.list==='viewed'?f.list:'recent',ascending:f.ascending===true,
      sort:f.sort==='cost'||f.sort==='tokens'||f.sort==='messages'||f.sort==='errors'?f.sort:'recent',
      day:validDay(f.day)?f.day:''}
    return {query,criteria,pinned:true,tab:tabs.find(t=>t===raw.tab)||'Daily',cost:raw.cost===true}
  } catch {return defaults}
}

function Summary({report:r}:{report:Analytics}) {
  const t=r.totals
  const base=(t.input??0)+(t.cacheRead??0)+(t.cacheWrite??0)
  const ratio=(n?:number,d?:number)=>n!==undefined&&d?n/d:undefined
  const percent=(n?:number)=>n==null?'':n.toLocaleString(undefined,{style:'percent',maximumFractionDigits:1})
  const average=ratio(t.tokens,r.messages)
  return <>
    <dl className="usage-summary">
      <div><dt>Tokens</dt><dd title={amount(t.tokens)}>{compact(t.tokens)}
        <small>{compact(t.input)} in · {compact(t.output)} out</small></dd></div>
      <div><dt>Sessions</dt><dd>{amount(r.sessionCount)}
        <small>{units(r.messages,'message',compact)}</small></dd></div>
      <div><dt>Estimated cost</dt><dd>{money(t.cost)}
        {r.messages && t.cost!=null ? <small>{money(t.cost/r.messages)} per message</small>:null}</dd></div>
      <div><dt>Tool calls</dt><dd>{compact(r.toolCalls)}
        {r.uniqueTools!=null&&<small>{units(r.uniqueTools,'distinct tool')}</small>}</dd></div>
    </dl>
    <details className="usage-details usage-statistics"><summary>More usage statistics</summary>
      <Row detail={[amount(t.cacheRead)+' read',amount(t.cacheWrite)+' written',t.cacheRead!=null&&base?percent(ratio(t.cacheRead,base))+' hit rate':''].filter(Boolean).join(' · ')}>Cache</Row>
      <Row detail={amount(r.user)+' from people · '+amount(r.assistant)+' from Bots'}>Messages</Row>
      <Row detail={amount(r.errors)+(r.errors!=null&&r.messages?' · '+percent(ratio(r.errors,r.messages))+' of messages':'')}>Errors</Row>
      {average!=null&&<Row detail={amount(Math.round(average))}>Tokens per message</Row>}
      {r.tokensPerMinute!=null&&<Row detail={amount(r.tokensPerMinute)}>Tokens per active minute</Row>}
      {(r.avgMs!=null||r.p95Ms!=null)&&<Row detail={amount(r.avgMs)+' ms average · '+amount(r.p95Ms)+' ms at the 95th percentile'}>Latency</Row>}
    </details>
  </>
}

function Limits({profile}:{profile:string}){
  const [retry,attempt]=useState(0)
  const status=useResource(()=>window.hq.call('clawUsage',{profile}),[profile,retry])
  const pending=status.value?.refreshing
  useEffect(()=>{
    if(!pending||retry>=4)return
    const id=setTimeout(()=>attempt(retry+1),[1000,2000,4000,6000][retry])
    return ()=>clearTimeout(id)
  },[pending,retry])
  return <Section title="Current provider limits" action={<Button label="Refresh provider limits" icon={RefreshCw}
    plain disabled={status.loading} onClick={()=>retry?attempt(0):status.reload()}/>}>
    <Feedback {...status}/>
    {pending&&<Row>{retry<4?'Updating provider limits…':'Provider limits are still updating. Try refreshing later.'}</Row>}
    {status.value&&!pending&&!status.value.groups.length&&<Row>No provider limits reported.</Row>}
    {status.value?.groups.map((group,i)=><ProviderDetails key={group.slug+i} group={group} mode="single" now={Date.now()}/>)}
  </Section>
}

function Dates({query,apply,cancel}:{query:ReportRequest;apply:(start:string,end:string)=>void;cancel:()=>void}){
  const today=calendarDay(new Date(),query.utc)
  const prior=calendarDay(new Date(Date.parse(today)-29*86400000),true)
  const [start,setStart]=useState(query.start||prior)
  const [end,setEnd]=useState(query.end||today)
  const valid=validDay(start)&&validDay(end)&&start<=end
  return <div className="report-dates">
    <label>From <input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>Through <input type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label>
    <button className="secondary" onClick={cancel}>Cancel</button>
    <button className="primary" disabled={!valid} onClick={()=>apply(start,end)}>Apply dates</button>
    {!valid&&<small role="alert">Choose valid dates in order.</small>}
  </div>
}

export function ClawUsageReport({profile}:{profile:string}){
  const owner=useHQ(s=>JSON.stringify([s.host?.gatewayId,s.host?.favoriteAccountDigest,profile]))
  return <UsageView key={owner} storage={'hq.openclaw.usage.'+owner} profile={profile}/>
}

function UsageView({storage,profile}:{storage:string;profile:string}){
  const bots=useHQ(s=>s.bots).filter(b=>!b.members)
  const [view,change]=useState(()=>initialView(storage,profile))
  const {query,criteria,tab,pinned,cost}=view
  const [dates,editDates]=useState(false)
  const [savingError,failed]=useState(false)
  const [pins,setPins]=useUsageList(storage+'.pins',1000)
  const [viewed,setViewed]=useUsageList(storage+'.viewed',100)
  const missing=!bots.some(b=>b.id===query.profile)
  const stamp=JSON.stringify(query)
  const response=useResource(async()=>{
    if(missing)throw Error('This Bot is unavailable. Choose another Bot for the report.')
    return {stamp,data:await window.hq.call('clawAnalytics',query)}
  },[stamp,missing])
  const report=response.value?.stamp===stamp&&!missing?response.value.data:undefined
  const filtered=report?filterSessions(report.sessions,criteria,pins,viewed,query.utc):[]
  function update(patch:Partial<View>){
    const next={...view,...patch}
    change(next)
    if(!next.pinned&&!pinned)return
    try{
      if(!next.pinned)localStorage.removeItem(storage)
      else localStorage.setItem(storage,JSON.stringify({...next,criteria:{...next.criteria,search:maskSecrets(next.criteria.search)}}))
      failed(false)
    }catch{failed(true)}
  }
  function changeReport(patch:Partial<ReportRequest>){
    editDates(false)
    const next={...query,...patch}
    if(next.range!=='custom'){delete next.start;delete next.end}
    update({query:next,criteria:{...criteria,day:''}})
  }
  const choices:[string,string][]=[['','All Bots'],...bots.map(b=>[b.id,'@'+b.id] as [string,string])]
  if(missing)choices.push([query.profile,'Unavailable Bot'])
  const creators:[string,string][]=(report?.identities||[]).map(c=>[c.key,c.name])
  if(query.creator&&!creators.some(([key])=>key===query.creator))creators.push([query.creator,'Selected identity'])
  return <div className="gateway-report claw-usage">
    <Section title="Usage report" action={<div className="report-buttons">
      <Button icon={pinned?PinOff:Pin} plain label={pinned?'Unpin usage view':'Pin usage view on this Mac'} aria-pressed={pinned}
        onClick={()=>update({pinned:!pinned})}/>
      <Button icon={RefreshCw} label="Refresh usage report" plain disabled={response.loading} onClick={response.reload}/>
    </div>}>
      <div className="report-controls">
        <Select label="Reporting period" value={dates?'custom':query.range} options={reportRanges.map(([id,title])=>[id,title])}
          change={value=>value==='custom'?editDates(true):changeReport({range:value as ReportRequest['range']})}/>
        <Select label="Include Bots" value={query.allAgents?'':query.profile} options={choices}
          change={id=>{changeReport({profile:id||profile,allAgents:!id,creator:undefined})}}/>
        <Select label="Report time zone" value={query.utc?'utc':'local'} options={[['local','Local time'],['utc','UTC']]}
          change={v=>changeReport({utc:v==='utc'})}/>
        {creators.length>0&&<Select label="Started by" value={query.creator||''} options={[['','All identities'],...creators]}
          change={creator=>changeReport({creator:creator||undefined})}/>}
      </div>
      {dates&&<Dates query={query} cancel={()=>editDates(false)} apply={(start,end)=>changeReport({start,end,range:'custom'})}/>}
      <Row detail={report?.start&&report.end?date(report.start,true)+' – '+date(report.end,true):undefined}
        right={<div className="report-buttons">
          {query.range==='custom'&&!dates&&<button className="secondary" onClick={()=>editDates(true)}>Edit dates</button>}
          <Toggle label="Include historical sessions" on={query.historical} change={historical=>changeReport({historical})}/>
        </div>}>Include historical sessions</Row>
      {pinned&&<p className="settings-note">This view and its filters are saved on this Mac.</p>}
      {savingError&&<p role="alert">This Mac couldn’t save the view.</p>}
    </Section>
    <Feedback {...response}/>
    {report&&<>
      {report.costOnly&&<p className="agent-note">Only the cost report is available. Session details are unavailable.</p>}
      {report.pending&&<p className="agent-note" role="status">OpenClaw is still calculating usage. Refresh for updated totals.</p>}
      <Summary report={report}/>
    </>}
    <div className="agent-pills" role="group" aria-label="Usage views">
      {tabs.map(name=><button key={name} aria-pressed={tab===name} onClick={()=>update({tab:name})}>{name}</button>)}
    </div>
    {tab==='Limits'&&<Limits profile={query.profile}/>}
    {report&&<>
      {tab==='Daily'&&<UsageDaily report={report} sessions={day=>update({tab:'Sessions',criteria:{...noCriteria,day}})}/>}
      {tab==='Sessions'&&<UsageSessions key={report.token} profile={query.profile} report={report} filtered={filtered}
        criteria={criteria} change={criteria=>update({criteria})} pins={pins} pin={id=>setPins(pins.includes(id)?pins.filter(p=>p!==id):[id,...pins])}
        viewed={id=>setViewed([id,...viewed.filter(v=>v!==id)])}/>}
      {tab==='Breakdown'&&<UsageRankings report={report} cost={cost} change={cost=>update({cost})}/>}
      {tab==='Activity'&&<UsageActivity report={report} utc={query.utc}/>}
      {tab!=='Limits'&&<div className="agent-actions left">
        <UsageExport name="openclaw-usage.json" build={()=>reportJSON(report,filtered)}>Save report JSON…</UsageExport>
        {tab==='Daily'&&!!report.daily.length&&<UsageExport name="openclaw-usage-daily.csv" build={()=>dailyCSV(report)}>Save daily CSV…</UsageExport>}
        {tab==='Sessions'&&!!filtered.length&&<UsageExport name="openclaw-usage-sessions.csv" build={()=>sessionsCSV(filtered)}>Save filtered CSV…</UsageExport>}
      </div>}
    </>}
  </div>
}

function useUsageList(key:string,limit:number) {
  function read(){
    try {
      const data:unknown=JSON.parse(localStorage.getItem(key)||'[]')
      if(Array.isArray(data))return data.filter((v):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)).slice(0,limit)
    }catch{}
    return [] as string[]
  }
  const [items,set]=useState<string[]>(read)
  useEffect(()=>{
    const update=(e:StorageEvent)=>{if(e.key===key)set(read())}
    window.addEventListener('storage',update)
    return ()=>window.removeEventListener('storage',update)
  },[key])
  return [items,(next:string[])=>{
    const value=next.slice(0,limit)
    set(value)
    try{localStorage.setItem(key,JSON.stringify(value))}catch{}
  }] as const
}
