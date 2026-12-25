import { computerWords } from '../../computerText'
import { uiText } from '../../shared/localization'
import {useHQ,toast} from '../../store'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, BarChart3, Copy, ListFilter, SquareTerminal } from 'lucide-react'
import { pretty, type UsageMetrics, type UsageReport } from '../../shared/agent'
import { Button, Dialog, copy, Feedback, Row, Section, Select, useResource } from '../ui'
import { ShareWithNous } from './DebugShare'
import { AgentSearch } from './Config'
import { Refresh } from './Workspace'
import type { FeatureProps } from './AgentHub'

const format = (value: number) => value.toLocaleString()
const money = (value: number) =>
  value.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })
const metrics = [
  ['tokens', 'Tokens'],
  ['calls', 'API calls'],
  ['sessions', 'Sessions'],
  ['estimate', 'Estimated cost'],
] as const
type Metric = (typeof metrics)[number][0]
function metricValue(item: UsageMetrics, key: Metric) {
  return key === 'tokens' ? item.input + item.output : item[key]
}
const dateLabel = (date: string) =>
  new Date(date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
function Chart({ data }: { data: UsageReport }) {
  const [key, select] = useState<Metric>('tokens')
  const [index, inspect] = useState<number>()
  const last = data.daily.length - 1
  const active = Math.max(0, Math.min(last, index ?? last))
  const current = data.daily[active]
  const values = data.daily.map((row) => metricValue(row, key))
  const max = Math.max(...values, 1e-9)
  const show = key === 'estimate' ? money : format
  const name = metrics.find(([id]) => id === key)![1]
  return (
    <div className="usage-timeline">
      <div className="agent-actions">
        <small>
          {dateLabel(current.day)} · {show(values[active])} {name.toLowerCase()}
        </small>
        <Select
          label={uiText("Chart metric")}
          value={key}
          change={(v) => select(v as Metric)}
          options={metrics.map(([k, v]) => [k, v])}
        />
      </div>
      <div className="usage-plot">
        <div className="usage-bars" aria-hidden="true">
          {values.map((v, i) => (
            <div
              className={active === i ? 'selected' : ''}
              key={i}
              style={{ height: Math.max(v ? 2 : 0, (100 * v) / max) + '%' }}
            />
          ))}
        </div>
        <input
          type="range"
          aria-label={uiText("Inspect daily usage")}
          min={0}
          max={last}
          step={1}
          value={active}
          aria-valuetext={dateLabel(current.day) + ' · ' + show(values[active]) + ' ' + name}
          onChange={(e) => inspect(Number(e.currentTarget.value))}
          onPointerMove={(e) => {
            const bounds = e.currentTarget.getBoundingClientRect()
            inspect(Math.floor(((e.clientX - bounds.left) * values.length) / bounds.width))
          }}
        />
      </div>
      <div className="usage-axis">
        <small>{dateLabel(data.daily[0].day)}</small>
        <small>{dateLabel(data.daily[last].day)}</small>
      </div>
      <small>
        {format(current.input)} {uiText("input ·")} {format(current.output)} {uiText("output ·")} {format(current.cached)} {uiText("cached ·")}{' '}
        {format(current.calls)} {uiText("API calls")}
      </small>
      <details className="usage-rows">
        <summary>{uiText("Daily figures")}</summary>
        {data.daily
          .filter((row) => row.sessions || row.calls || row.input || row.output)
          .reverse()
          .map((row) => (
            <div key={row.day}>
              <span>{dateLabel(row.day)}</span>
              <span>{show(metricValue(row, key))}</span>
            </div>
          ))}
      </details>
    </div>
  )
}
const reports = [
  ['models', 'Models'],
  ['tasks', 'Auxiliary tasks'],
  ['tools', 'Tools'],
  ['skills', 'Skills'],
] as const
function Usage({ data }: { data: UsageReport }) {
  const [view, show] = useState<(typeof reports)[number][0]>('models')
  const total = data.total
  const items = data[view]
  return (
    <>
      <div className="usage-totals">
        {metrics.map(([key, name]) => (
          <div key={key}>
            <small>{name}</small>
            <strong>{key === 'estimate' ? money(total.estimate) : format(metricValue(total, key))}</strong>
          </div>
        ))}
      </div>
      {total.sessions || total.calls ? (
        <Chart data={data} />
      ) : (
        <p className="agent-empty">
          <BarChart3 size={22} />
          {uiText("No recorded sessions during this period.")}
        </p>
      )}
      <p className="agent-note">
        Session totals include {format(total.cached)} cached tokens and {format(total.reasoning)} reasoning
        tokens. Hermes reports{' '}
        {total.actual ? money(total.actual) + ' in actual costs.' : 'no actual charge total.'} Model rows can
        include auxiliary work. Estimates are separate from provider invoices.
      </p>
      <div className="agent-pills">
        {reports.map(([v, name]) => (
          <button key={v} aria-pressed={view === v} onClick={() => show(v)}>
            {name}
          </button>
        ))}
      </div>
      <Section>
        {items.map((item, i) => (
          <Row
            key={i}
            detail={
              'count' in item
                ? undefined
                : format(item.input) +
                  ' input · ' +
                  format(item.output) +
                  ' output · ' +
                  format(item.calls) +
                  ' calls'
            }
            right={<small>{'count' in item ? format(item.count) + ' uses' : money(item.estimate)}</small>}
          >
            {item.name || uiText("Unspecified")}
          </Row>
        ))}
        {!items.length && <Row>{uiText("No recorded activity in this category.")}</Row>}
      </Section>
    </>
  )
}
function CompareUsage({days,local}:{days:number;local?:boolean}){
  const roster=useHQ(s=>local?s.localBots:s.bots)
  const profiles=roster.filter(b=>!b.members&&!b.hidden).map(b=>b.id)
  const [enabled,enable]=useState(false)
  const generation=useRef(0)
  useEffect(()=>()=>{generation.current++},[enabled,days,JSON.stringify(profiles)])
  const result=useResource(async()=>{
    if(!enabled)return
    const token=generation.current
    const rows:{id:string;total?:UsageMetrics}[]=[]
    // Local analytics starts a Hermes process. Read one profile at a time.
    for(const id of profiles){
      if(token!==generation.current)return
      const report=await window.hq.call('agentUsage',{profile:id,days}).catch(()=>undefined)
      rows.push({id,total:report?.total})
    }
    return rows
  },[enabled,days,JSON.stringify(profiles)])
  if(profiles.length<2)return null
  return <Section title={uiText("Compare Bots")}>
    <Row action={()=>enable(!enabled)} detail={'Last '+days+computerWords(' days on this Mac.')}>{enabled?uiText("Hide comparison"):uiText("Compare usage across Bots")}</Row>
    {enabled&&<>
      <Feedback {...result}/>
      {result.value?.map(({id,total})=><Row key={id} detail={total?
        [format(total.sessions)+' sessions',format(total.calls)+' calls',format(total.input+total.output)+' tokens'].join(' · '):uiText("Usage unavailable")}
        right={total?<small>{money(total.estimate)} {uiText("estimated")}</small>:undefined}>@{id}</Row>)}
    </>}
  </Section>
}
export function Analytics({ bot, go, local }: FeatureProps) {
  const [days, period] = useState(7)
  const source = useResource(() => window.hq.call('agentUsage', { profile: bot.id, days }), [bot.id, days])
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('system')}>
          <ArrowLeft size={14} />
          {uiText("System")}
        </button>
        <span className="spacer" />
        <Select
          label={uiText("Usage period")}
          value={String(days)}
          change={(v) => period(Number(v))}
          options={[7, 30, 90, 365].map((n) => [String(n), 'Last ' + n + ' days'])}
        />
        <Refresh label={uiText("usage")} refresh={source.reload} />
      </div>
      <h3 className="agent-heading">{uiText("Usage analytics")}</h3>
      <p className="agent-note">
        Local Hermes activity for <strong>@{bot.id}</strong> · Rolling {days} days, grouped by calendar date.
      </p>
      <Feedback {...source} />
      {source.value && <Usage key={days} data={source.value} />}
      <CompareUsage days={days} local={local}/>
    </>
  )
}
export function Logs({ bot, go }: FeatureProps) {
  const host=useHQ(s=>s.host)
  const [report,review]=useState<string>()
  const [file, pick] = useState('agent')
  const [level, setLevel] = useState('ALL')
  const [component, area] = useState('all')
  const [limit, lines] = useState(100)
  const [q, type] = useState('')
  const data = useResource(
    () => window.hq.call('agentLogs', { profile: bot.id, file, level, component, limit }),
    [bot.id, file, level, component, limit],
  )
  const rows =
    data.value?.lines.filter((line) => line.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())) || []
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={() => go('system')}>
          <ArrowLeft size={14} />
          {uiText("System")}
        </button>
        <span className="spacer" />
        <button className="secondary" onClick={() => go('console', 'logs')}>
          <SquareTerminal size={14} />
          Log commands
        </button>
        <Refresh label={uiText("logs")} refresh={data.reload} />
      </div>
      <h3 className="agent-heading">{uiText("Logs")}</h3>
      <p className="agent-note">
        Latest lines from <strong>@{bot.id}</strong> {computerWords('on this Mac. Hermes masks recognized secrets. Review the text before sharing it.')}
      </p>
      <div className="agent-actions left">
        <ListFilter size={15} />
        <Select
          label={uiText("Log file")}
          value={file}
          change={pick}
          options={(data.value?.files || [file]).map((f) => [f, pretty(f)])}
        />
        <Select
          label={uiText("Log level")}
          value={level}
          change={setLevel}
          options={['ALL', 'DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'].map((l) => [
            l,
            l === 'ALL' ? 'All levels' : pretty(l.toLowerCase()) + ' +',
          ])}
        />
        <Select
          label={uiText("Log component")}
          value={component}
          change={area}
          options={['all', ...(data.value?.components || [])].map((c) => [
            c,
            c === 'all' ? 'All components' : pretty(c),
          ])}
        />
        <Select
          label={uiText("Line limit")}
          value={String(limit)}
          change={(v) => lines(Number(v))}
          options={[50, 100, 250, 500].map((n) => [String(n), n + ' lines'])}
        />
      </div>
      {report!==undefined&&<Dialog header label={uiText("Review support report")} onClose={()=>review(undefined)}
        footer={<>
          <button className="secondary" onClick={()=>review(undefined)}>{uiText("Cancel")}</button>
          <button className="secondary" disabled={!report.trim()} onClick={()=>void copy(report)}>{uiText("Copy report")}</button>
          {host?.platform==='darwin'&&<button className="primary" disabled={!report.trim()}
            onClick={()=>void window.hq.call('shareText',{text:report}).catch(toast)}>{uiText("Share…")}</button>}
        </>}>
        <div className="dialog-body">
          <p>{uiText("Remove any personal details or credentials before sharing. Only the text below will be included.")}</p>
          <textarea className="field report-review" rows={12} data-focus aria-label={uiText("Support report")} value={report} onChange={e=>review(e.target.value)}/>
        </div>
      </Dialog>}
      <AgentSearch value={q} change={type} label={uiText("Search loaded lines")} />
      <Feedback {...data} />
      {data.value && (
        <div className="console-output">
          <div className="agent-actions">
            <small>{rows.length} matching lines</small>
            <button className="secondary" disabled={!rows.length} onClick={()=>review([
              'HQ Bot '+(host?.version??'')+' · '+(host?.platform??''),
              file+' · '+level+' · '+component,
              ...rows
            ].join('\n'))}>{uiText("Review report")}</button>
            <ShareWithNous bot={bot} />
            <Button
              icon={Copy}
              plain
              size={14}
              disabled={!rows.length}
              label={uiText("Copy visible log lines")}
              onClick={() => void copy(rows.join('\n'))}
            />
          </div>
          {rows.length ? (
            <pre aria-label={uiText("Log output")}>{rows.join('\n')}</pre>
          ) : (
            <p>{uiText("No matching log entries.")}</p>
          )}
        </div>
      )}
    </>
  )
}
