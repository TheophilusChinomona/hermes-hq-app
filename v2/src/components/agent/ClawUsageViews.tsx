import { uiText } from '../../shared/localization'
import {useState} from 'react'
import {activityByTime,type Analytics} from '../../shared/clawAnalytics'
import {Row,Section,Select} from '../ui'
import {units,date,money,Breakdown,UsageChart} from './UsageChart'

const metrics=[['types','Token types'],['tokens','Total tokens'],['cost','Cost'],['messages','Messages'],['toolCalls','Tool calls'],['errors','Errors']] as const
const legend=['Input','Output','Cache read','Cache write']
export function UsageDaily({report,sessions}:{report:Analytics;sessions:(day:string)=>void}){
  const [mode,show]=useState<typeof metrics[number][0]>('types')
  const [offset,page]=useState(0)
  const days=report.daily
  if(!days.length)return <p className="settings-note">{uiText("No daily activity reported for these dates.")}</p>
  const start=Math.max(0,days.length-offset-366)
  const visible=days.slice(start,days.length-offset)
  const hasTypes=visible.some(d=>d.input||d.output||d.cacheRead||d.cacheWrite)
  const metric=mode==='types'&&!hasTypes?'tokens':mode
  const title=metrics.find(([key])=>key===metric)![1]
  const points=visible.map(d=>{
    const series=[d.input,d.output,d.cacheRead,d.cacheWrite]
    const parts=metric==='types'?series:[d[metric]]
    const description=[date(d.date,true),units(d.tokens,'token'),money(d.cost),units(d.messages,'message'),
      metric==='toolCalls'?units(d.toolCalls,'tool call'):'',metric==='errors'?units(d.errors,'error'):''].filter(Boolean).join(' · ')
    return {key:d.date,label:date(d.date),parts,description}
  })
  return <Section title={uiText("Daily usage")} action={<Select label={uiText("Daily metric")} value={metric}
    options={metrics.filter(([k])=>k!=='types'||hasTypes).map(([k,t])=>[k,t])} change={v=>show(v as typeof mode)}/>}>
    {days.length>366&&<div className="report-controls">
      <button className="secondary" disabled={start===0} onClick={()=>page(offset+366)}>{uiText("Earlier days")}</button>
      <span>{start+1}–{days.length-offset} of {days.length}</span>
      <button className="secondary" disabled={!offset} onClick={()=>page(offset-366)}>{uiText("Later days")}</button>
    </div>}
    {points.some(d=>d.parts.some(n=>n!=null))?<UsageChart points={points} name={'Daily '+title.toLowerCase()}
      legend={metric==='types'?legend:undefined}
      action={report.sessions.length?day=><button className="secondary" onClick={()=>sessions(day)}>Show sessions for {date(day)}</button>:undefined}/>:
      <p className="settings-note">This report doesn’t include daily {title.toLowerCase()}.</p>}
    <details className="usage-details"><summary>Daily records ({visible.length})</summary>
      {visible.slice().reverse().map(d=><Row key={d.date} action={report.sessions.length?()=>sessions(d.date):undefined}
        detail={[units(d.tokens,'token'),money(d.cost),units(d.messages,'message'),units(d.toolCalls,'tool call'),units(d.errors,'error')].join(' · ')}>
        {date(d.date,true)}</Row>)}
    </details>
  </Section>
}

export function UsageRankings({report,cost,change}:{report:Analytics;cost:boolean;change:(v:boolean)=>void}){
  const groups=[
    ['Bots',report.agents],['Providers',report.providers],['Models',report.models],['Channels',report.channels],['Started by',report.creators],
  ] as const
  if(!groups.some(([,items])=>items.length)&&!report.tools.length)return <p className="settings-note">{uiText("No breakdown reported for these dates.")}</p>
  return <>
    <div className="agent-actions left">
      <Select label={uiText("Compare by")} value={cost?'cost':'tokens'} options={[['tokens',uiText("Tokens")],['cost',uiText("Cost")]]} change={v=>change(v==='cost')}/>
    </div>
    <div className="usage-split">
      {groups.map(([title,items])=><Breakdown key={title} title={title} currency={cost} items={
        items.map(r=>({name:r.name,value:cost?r.cost:r.tokens,unit:'tokens',
          detail:[cost?units(r.tokens,'token'):money(r.cost),r.count!=null?units(r.count,title==='Started by'?'session':'use'):''].filter(Boolean).join(' · ')}))
          .sort((a,b)=>(b.value??-1)-(a.value??-1))
      }/>)}
      <Breakdown title={uiText("Tools")} items={report.tools.map(r=>({name:r.name,value:r.count,unit:'uses'})).sort((a,b)=>(b.value??0)-(a.value??0))}/>
    </div>
  </>
}

export function UsageActivity({report,utc}:{report:Analytics;utc:boolean}){
  const activity=activityByTime(report.sessions,utc)
  const [metric,show]=useState<'weekdays'|'hours'|'errors'>('weekdays')
  const label=metric==='weekdays'?'Tokens by weekday':metric==='hours'?'Tokens by hour':'Errors by hour'
  const peaks=report.daily.filter(r=>r.errors).sort((a,b)=>b.errors!-a.errors!).slice(0,10)
  return <>
    <p className="agent-note">Each session counts at its last activity in {utc?'UTC':'local time'}. {report.limited?'Only sessions in the returned list are included.':''}</p>
    <Section title={uiText("Activity by time")} action={<Select label={uiText("Activity measure")} value={metric} change={v=>show(v as typeof metric)}
      options={[['weekdays',uiText("Weekdays")],['hours',uiText("Hours")],['errors',uiText("Error hours")]]}/>}>
      {report.sessions.some(s=>s.recent&&!s.computing)?<UsageChart key={metric} name={label} points={activity[metric].map((n,i)=>{
        const stamp=metric==='weekdays'?new Date(Date.UTC(2026,1,1+i)).toLocaleDateString(undefined,{weekday:'short',timeZone:'UTC'}):String(i).padStart(2,'0')+':00'
        return {key:stamp,label:stamp,parts:[n],description:stamp+' · '+units(n,metric==='errors'?'error':'token')}
      })}/>:<p className="settings-note">{uiText("No timed sessions reported.")}</p>}
    </Section>
    <Breakdown title={uiText("Peak error days")} items={peaks.map(d=>({name:date(d.date,true),value:d.errors,unit:'errors'}))}/>
  </>
}
