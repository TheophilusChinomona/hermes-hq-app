import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import {useState,type ReactNode} from 'react'
import {Pin,PinOff,Search} from 'lucide-react'
import {noCriteria,detailJSON,type Analytics,type SessionCriteria,type ReportSession} from '../../shared/clawAnalytics'
import {errorText} from '../../shared/identity'
import {Button,Dialog,Feedback,Row,Section,Select,useResource} from '../ui'
import {units,UsageChart,amount,money,date} from './UsageChart'

export function UsageExport({build,name,children}:{build:()=>string;name:string;children:ReactNode}) {
  const [busy,working]=useState(false)
  const [error,fail]=useState('')
  async function save(){
    working(true)
    fail('')
    try{await window.hq.call('export',{name,content:build()})}
    catch(error){fail(errorText(error))}
    finally{working(false)}
  }
  return <>
    <button className="secondary" disabled={busy} onClick={save}>{children}</button>
    {error&&<span role="alert">{errorWords(error)}</span>}
  </>
}

function SessionDetail({profile,session:s,token,close}:{profile:string;session:ReportSession;token:string;close:()=>void}){
  const detail=useResource(()=>window.hq.call('clawUsageDetail',{profile,token,id:s.id}),[profile,token,s.id])
  const data=detail.value
  const [metric,change]=useState<'tokens'|'cumulativeTokens'|'cost'>('tokens')
  return <Dialog header label={uiText("Session usage")} className="claw-usage-dialog" onClose={close}>
    <div className="dialog-body gateway-report">
      <Section title={s.label}>
        <Row detail={['@'+s.agent,s.channel,s.provider,s.model].filter(Boolean).join(' · ')}>{s.key}</Row>
        <Row detail={[units(s.messages,'message'),units(s.errors,'error'),units(s.toolCalls,'tool call')].join(' · ')}>
          {amount(s.tokens)} tokens · {money(s.cost)}
        </Row>
        {(s.first||s.recent)&&<Row detail={s.recent?new Date(s.recent).toLocaleString():undefined}>
          {s.first?'Started '+new Date(s.first).toLocaleString():'Last active'}
        </Row>}
        {s.historical!=null&&s.historical>1&&<Row detail={uiText("The turn chart and messages describe the current conversation.")}>{s.historical} historical sessions</Row>}
        {s.contextTokens!=null&&<Row detail={uiText("Approximation from prompt, tools, skills and workspace files")}>{uiText("About")} {amount(s.contextTokens)} context tokens</Row>}
        {!!s.tools.length&&<Row detail={s.tools.join(', ')}>{uiText("Tools")}</Row>}
      </Section>
      <Feedback {...detail}/>
      {data&&<>
        <Section title={uiText("Activity by turn")} action={<Select label={uiText("Turn measure")} value={metric} change={v=>change(v as typeof metric)}
          options={[['tokens',uiText("Tokens")],['cumulativeTokens',uiText("Cumulative tokens")],['cost',uiText("Cost")]]}/>}>
          {data.turns.some(t=>t[metric]!=null)?<UsageChart name="Activity by turn" points={data.turns.map(t=>({
            key:String(t.turn),label:'Turn '+t.turn,description:'Turn '+t.turn+' · '+amount(t.tokens)+' tokens · '+amount(t.cumulativeTokens)+' cumulative · '+money(t.cost),
            parts:[t[metric]],
          }))}/>:<p className="settings-note">{uiText("No turn data available for this measure.")}</p>}
          {data.limited&&<p className="settings-note">Showing the first {amount(data.turns.length)} turns.</p>}
        </Section>
        <Section title={uiText("Recent messages")}>
          {data.logs.map((entry,i)=><Row key={i} detail={<span className="usage-message">{entry.content}</span>}>
            {entry.role==='user'?uiText("You"):uiText("Bot")}{entry.tokens!=null?' · '+units(entry.tokens,'token'):''}{entry.cost!=null?' · '+money(entry.cost):''}
          </Row>)}
          {!data.logs.length&&<p className="settings-note">{uiText("No visible messages available.")}</p>}
        </Section>
        <div className="agent-actions left">
          <UsageExport name="openclaw-session-usage.json" build={()=>detailJSON(s,data)}>{uiText("Save session with messages…")}</UsageExport>
        </div>
      </>}
    </div>
  </Dialog>
}

function options(value:string,choices:string[],title:string):[string,string][] {
  return [['','All '+title],...[...new Set([...choices,value])].filter(Boolean).sort().map(v=>[v,v] as [string,string])]
}

export function UsageSessions({profile,report,criteria,filtered,change,pins,pin,viewed}:{
  profile:string;report:Analytics;criteria:SessionCriteria;filtered:ReportSession[]
  change:(criteria:SessionCriteria)=>void;pins:string[];pin:(id:string)=>void;viewed:(id:string)=>void
}){
  const [shown,show]=useState(20)
  const [selected,inspect]=useState<ReportSession>()
  const {sessions}=report
  const update=(patch:Partial<SessionCriteria>)=>{
    show(20)
    change({...criteria,...patch})
  }
  const hasFilters=!!(criteria.channel||criteria.model||criteria.provider||criteria.tool||criteria.search||criteria.day||criteria.list!=='recent')
  return <>
    <div className="agent-filters">
      <label className="search-field"><Search size={15}/>
        <input type="search" value={criteria.search} maxLength={500} placeholder={uiText("Find a session")} aria-label={uiText("Find a usage session")}
          onChange={e=>update({search:e.target.value})}/></label>
      <Select label={uiText("Session list")} value={criteria.list} options={[['recent',uiText("Recent")],['viewed',uiText("Recently viewed")],['pinned',uiText("Pinned")]]}
        change={v=>update({list:v as SessionCriteria['list']})}/>
    </div>
    <div className="agent-filters">
      {(['channel','provider','model','tool'] as const).map(field=><Select key={field} label={'Filter by '+field}
        value={criteria[field]} options={options(criteria[field],field==='tool'?sessions.flatMap(s=>s.tools):sessions.map(s=>s[field]),field+'s')}
        change={v=>update({[field]:v})}/>)}
      {criteria.day&&<button className="secondary" onClick={()=>update({day:''})}>{date(criteria.day,true)} ×</button>}
      {hasFilters&&<button className="secondary" onClick={()=>update(noCriteria)}>{uiText("Clear filters")}</button>}
    </div>
    <details className="usage-help"><summary>{uiText("Search options")}</summary>
      <p>Combine words and filters such as <code>agent:main model:writer* tool:review has:errors mintokens:100</code>. You can also filter by key, provider and channel.</p>
    </details>
    {report.limited&&<p className="agent-note">{uiText("Showing up to 1,000 sessions. Choose fewer days to narrow the list.")}</p>}
    {report.omitted&&<p className="agent-note">{uiText("Duplicate or unavailable sessions have been left out.")}</p>}
    <Section title={'Sessions · '+amount(filtered.length)} action={<div className="report-buttons">
      <Select label={uiText("Sort usage sessions")} value={criteria.sort} change={v=>update({sort:v as SessionCriteria['sort']})}
        options={[['recent',uiText("Recent")],['tokens',uiText("Tokens")],['cost',uiText("Cost")],['messages',uiText("Messages")],['errors',uiText("Errors")]]}/>
      <Select label={uiText("Sort direction")} value={criteria.ascending?'up':'down'} change={v=>update({ascending:v==='up'})}
        options={[['down',uiText("Descending")],['up',uiText("Ascending")]]}/>
    </div>}>
      {filtered.slice(0,shown).map(s=>{
        const pinned=pins.includes(s.id)
        return <div className="report-session" key={s.id}>
          <Row detail={['@'+s.agent,s.model,s.channel,s.computing?'Calculating…':units(s.tokens,'token'),s.computing?'':money(s.cost),
            s.messages!=null?units(s.messages,'message'):'',s.errors?units(s.errors,'error'):'',s.recent?new Date(s.recent).toLocaleString():''].filter(Boolean).join(' · ')}
            action={s.inspectable?()=>{viewed(s.id);inspect(s)}:undefined}>{s.label}</Row>
          <Button icon={pinned?PinOff:Pin} plain aria-pressed={pinned} label={(pinned?'Unpin ':'Pin ')+s.label} onClick={()=>pin(s.id)}/>
        </div>
      })}
      {!filtered.length&&<p className="settings-note">{hasFilters?'No sessions match these filters.':'No sessions reported for these dates.'}</p>}
      {filtered.length>shown&&<Row action={()=>show(shown+20)}>{uiText("Show more sessions")}</Row>}
    </Section>
    {selected&&<SessionDetail profile={profile} token={report.token} session={selected} close={()=>inspect(undefined)}/>}
  </>
}
