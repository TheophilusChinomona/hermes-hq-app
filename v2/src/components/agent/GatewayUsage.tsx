import { uiText } from '../../shared/localization'
import {useEffect,useState} from 'react'
import {RefreshCw} from 'lucide-react'
import type {Ops} from '../../shared/types'
import {useHQ} from '../../store'
import {Button,Feedback,Row,Section,Select,useResource} from '../ui'
import {units,UsageChart,Breakdown,amount,compact,money,date} from './UsageChart'

type Report=Ops['gatewayUsage'][1]
type Day=Report['daily'][number]
type Metric='tokens'|'sessions'
const activity=(d:Day)=>[units(d.tokens,'token'),d.sessions==null?'':units(d.sessions,'session'),
  d.cost==null?'':money(d.cost)].filter(Boolean).join(' · ')

function Totals({data}:{data:Report}) {
  const peak=data.daily.reduce<Day|undefined>((best,d)=>d.tokens>(best?.tokens??0)?d:best,undefined)
  const days=data.days
  const rate=data.sessions==null?'':(data.sessions/days).toLocaleString(undefined,{maximumFractionDigits:1})+' per day'
  return <dl className="usage-summary">
    <div><dt>{uiText("Tokens")}</dt><dd title={amount(data.tokens)}>{compact(data.tokens)}
      <small>{compact(data.input)} in · {compact(data.output)} out</small></dd></div>
    <div><dt>{uiText("Sessions")}</dt><dd title={amount(data.sessions)}>{compact(data.sessions)}
      {rate && <small>{rate}</small>}</dd></div>
    <div><dt>{uiText("Estimated cost")}</dt><dd>{money(data.cost)}
      {data.cost!=null && <small>{money(data.cost/days)} per day</small>}</dd></div>
    <div><dt>{uiText("Busiest day")}</dt><dd>{peak?date(peak.day):'—'}
      {peak && <small>{compact(peak.tokens)} {uiText("tokens")}</small>}</dd></div>
  </dl>
}

function DailyUsage({rows}:{rows:Day[]}) {
  const [metric,setMetric]=useState<Metric>('tokens')
  return <Section title={uiText("Daily activity")} action={<Select label={uiText("Daily metric")} value={metric}
    options={[['tokens',uiText("Tokens")],['sessions',uiText("Sessions")]]} change={m=>setMetric(m as Metric)}/>}>
    <UsageChart name={metric==='tokens'?'Daily tokens':'Daily sessions'} legend={metric==='tokens'?['Input','Output']:undefined}
      points={rows.map(d=>({key:d.day,label:date(d.day),description:date(d.day,true)+' · '+activity(d),parts:metric==='tokens'?[d.input,d.output]:[d.sessions]}))}/>
    <details className="usage-details"><summary>Daily records ({rows.length})</summary>
      {rows.slice().reverse().map(d=><Row key={d.day}
        detail={activity(d)+' · '+amount(d.input)+' in · '+amount(d.output)+' out'}>{date(d.day,true)}</Row>)}
    </details>
  </Section>
}

function ReportBody({data}:{data:Report}) {
  const empty=!data.tokens && !data.sessions && !data.cost && !data.skills.length && !data.models.length &&
    !data.daily.some(day=>day.sessions||day.tokens||day.cost)
  const details=(row:{sessions?:number;cost?:number})=>[row.sessions==null?'':units(row.sessions,'session'),
    row.cost==null?'':money(row.cost)].filter(Boolean).join(' · ')
  if (empty) return <p className="settings-note">{uiText("No usage recorded for this period.")}</p>
  return <>
    <Totals data={data}/>
    {(data.cacheRead!=null||data.cacheWrite!=null) && <div className="usage-cache">
      Cache · {amount(data.cacheRead)} read · {amount(data.cacheWrite)} written
    </div>}
    {!!data.daily.length && <DailyUsage key={data.days} rows={data.daily}/>}
    <div className="usage-split">
      <Breakdown title={uiText("Models")} items={data.models.map(r=>({name:r.name,detail:details(r),value:r.tokens,unit:'tokens'}))}/>
      <Breakdown title={uiText("Skills")} items={data.skills.map(r=>({name:r.name,value:r.uses,unit:'uses'}))}/>
    </div>
    {data.bots.length>1&&<Breakdown title={uiText("Bots")} items={data.bots.map(r=>({name:'@'+r.profile,detail:details(r),value:r.tokens,unit:'tokens'}))}/>}
  </>
}

export function GatewayUsage() {
  const identity=useHQ(s=>JSON.stringify([s.host?.gatewayId,s.host?.favoriteAccountDigest,s.bots.filter(b=>!b.members).map(b=>b.id).sort()]))
  return <UsageHistory key={identity}/>
}

function UsageHistory() {
  const [days,period]=useState(30)
  const report=useResource(()=>window.hq.call('gatewayUsage',{days}),[days])
  const [last,setLast]=useState<Report>()
  useEffect(()=>{if(report.value)setLast(report.value)},[report.value])
  const data=report.error?.includes('list of Bots changed')?undefined:report.value??last
  return <div className="gateway-report">
    <Section title={uiText("Gateway usage history")} action={<Select label={uiText("Reporting period")} value={String(days)}
      options={[7,30,90,365].map(d=>[String(d),d+' days'])} change={v=>period(Number(v))}/>}>
      <Row detail={!data?undefined:data.totalBots!==data.bots.length
        ? 'Partial report. '+data.bots.length+' of '+data.totalBots+' Bots responded.'
        : 'All Bots on this gateway.'}
        right={<Button plain icon={RefreshCw} label={uiText("Refresh gateway totals")} disabled={report.loading} onClick={report.reload}/>}>
        {data?'Last '+data.days+' days':'Gateway totals'}
      </Row>
      <Feedback {...report}/>
      {report.error && data && <p className="settings-note">Showing the last successful {data.days}-day report.</p>}
    </Section>
    {data && <ReportBody data={data}/>}
  </div>
}
