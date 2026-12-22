import { uiText } from '../shared/localization'
import {useEffect,useState} from 'react'
import {RefreshCw} from 'lucide-react'
import {useHQ} from '../store'
import type {JobModel} from '../shared/jobs'
import {modelCatalog,alias} from '../shared/providerMenus'
import {tileName} from '../shared/tiles'
import {modelTitle,samePick,tileActivity,tileJobKey,type ScheduledTile,type TileChoices} from '../shared/tileModels'
import {applyModels,choiceFor,reviewModels,tileSchedules,type TilePlan} from '../tileSchedules'
import {Button,Feedback,Row,Section,useResource} from './ui'
import {useAction} from './agent/Workspace'
import type {FeatureProps} from './agent/AgentHub'
import {TileUpdates} from './TileUpdates'

type Input={
  profile:string
  rows:ScheduledTile[]
  single?:boolean
  protect:(kind?:'setting edit')=>void
  cancel?:()=>void
  refresh:()=>void
}
type Review={items:TilePlan[];before:TileChoices;changes:Partial<TileChoices>}

export function TileModelEditor({profile,rows,single,protect,cancel,refresh}:Input){
 const key=single?tileJobKey(profile,rows[0].job.job_id):''
 const menus=useHQ(s=>s.prefs.providerPrefs)
 const readOnly=useHQ(s=>s.host?.readOnly)
 const [initial,changeInitial]=useState(()=>choiceFor(key))
 const [chosen,pick]=useState(single?initial.override:initial.primary)
 const [fallback,rescue]=useState(initial.fallback)
 const [review,inspect]=useState<Review>()
 const [result,report]=useState('')
 const action=useAction()
 const dirty=!samePick(chosen,single?initial.override:initial.primary)||!samePick(fallback,initial.fallback)
 useEffect(()=>{
   if(dirty||action.busy||review)protect('setting edit')
   return ()=>protect()
 },[dirty,protect,action.busy,review])
 const catalog=useResource(()=>window.hq.rpc(profile,'model.options',{include_unconfigured:false,picker_usage:false}),[profile])
 const picks:JobModel[]=[]
 for(const p of modelCatalog(menus,catalog.value?.providers??[]))
   for(const model of p.models??[])picks.push({provider:p.slug,model})
 for(const saved of [chosen,fallback])
   if(saved&&!picks.some(p=>samePick(p,saved)))picks.push(saved)
 function row(label:string,follower:string,current:JobModel|undefined,set:(value?:JobModel)=>void){
   return <Row right={<select aria-label={label} className="field"
     disabled={action.busy||!!readOnly} value={current?picks.findIndex(p=>samePick(current,p)):-1}
     onChange={e=>{set(picks[Number(e.target.value)]);report('');action.reset()}}>
     <option value={-1}>{follower}</option>
     {picks.map(({provider,model},i)=><option key={i} value={i}>{alias(menus,provider,model)||model} · {alias(menus,provider)||provider}</option>)}
    </select>}>{label}</Row>
 }
 const duplicate=!single&&!!chosen&&samePick(chosen,fallback)
 const count=review?.items.filter(row=>row.change).length||0
 function preview(){
   void action.run(async()=>{
     report('')
     const changes=single?{override:chosen}:{primary:chosen,fallback}
     const items=await reviewModels(rows,changes)
     inspect({items,changes,before:initial})
   })
 }
 function save(){
   if(!review)return
   void action.run(async()=>{
     const {updated,failures}=await applyModels(review.items,review.before,review.changes,key)
     report((!single||!failures.length?'Choices saved. ':'')+updated+(updated===1?' job updated.':' jobs updated.'))
     changeInitial(choiceFor(key))
     inspect(undefined)
     if(failures.length)throw Error(failures.join(' · '))
     refresh()
   })
 }
 return <div className="tile-models">
  {review?<><Section title={uiText("Review tile models")}>
    {review.items.map(item=><Row key={item.key} detail={item.error||item.message+(item.unsupported?' · This scheduler cannot set a separate fallback.':'')}>
      {item.pin.profile} · {tileName(item.pin)}
    </Row>)}
    {!rows.length&&<Row>{uiText("Save these choices for future tile schedules.")}</Row>}
  </Section>
  <p className="hint">{uiText("Changes apply everywhere these jobs run. Script-only jobs keep their scripts.")}</p>
  <div className="tile-actions">
    <button className="secondary" disabled={action.busy} onClick={()=>{inspect(undefined);action.reset()}}>{uiText("Back")}</button>
    <button className="primary" disabled={!!readOnly||action.busy} onClick={save}>
      {count?'Apply to '+count+(count===1?' job':' jobs'):'Save choices'}</button>
  </div></>:<>
    <Section title={single?'Model for this tile':'Tile updates on this gateway'}>
      {row(single?'Tile model':'Default model',single?'Follow gateway settings':'Each Bot’s own',chosen,pick)}
      {!single&&row('Fallback model','Each Bot’s own',fallback,rescue)}
    </Section>
    <Feedback {...catalog}/>
    <p className="hint">{single?'This choice takes priority over '+(initial.primary?modelTitle(initial.primary):'the Bot’s model')+
      ' and applies to every tile using this job.':'New schedules start with this default. Existing manual models and individual tile choices stay in place.'}</p>
    {fallback&&<p className="hint">If a selected model fails, supported schedulers can try {modelTitle(fallback)}. Jobs using the Bot default follow its fallback settings.</p>}
    {duplicate&&<p role="alert" className="danger">{uiText("Choose a different fallback model.")}</p>}
    <div className="tile-actions">
      {cancel&&<button className="secondary" disabled={action.busy} onClick={cancel}>{uiText("Cancel")}</button>}
      {!readOnly&&<button className="secondary" disabled={action.busy||duplicate} onClick={preview}>{uiText("Review model changes")}</button>}
    </div>
  </>}
  {result&&<p role="status" className="hint">{result}</p>}
  {action.feedback}
 </div>
}

export function TileModelSettings({bot,protect}:FeatureProps){
 const [updates,manage]=useState(false)
 const readOnly=useHQ(s=>s.host?.readOnly)
 const data=useResource(async()=>{
   const board=await window.hq.call('tiles',{action:'list'})
   const unavailable=new Set<string>()
   const pins=board.pins.filter(p=>{
     if(p.kind!=='file'||!p.jobId)return false
     if(!board.ownerIds||board.ownerIds.includes(p.profile))return true
     unavailable.add(p.profile)
     return false
   })
   const {linked,missing}=await tileSchedules(pins)
   return {pins,linked,missing:[...unavailable,...missing]}
 },[],true)
 const loaded=data.value
 const info=tileActivity(loaded?.linked??[])
 const extra=[info.scripts&&info.scripts+' script only',info.failed&&info.failed+' need attention',
   info.unknown&&info.unknown+' with unknown frequency'].filter(Boolean).join(' · ')
 return <>
   <Section title={uiText("Scheduled tiles")} action={<Button label={uiText("Refresh tile activity")} plain icon={RefreshCw}
     onClick={data.reload} disabled={data.loading}/>}>
     {loaded&&<Row detail={extra||undefined}>{info.active} active · {info.paused} paused
       {info.daily>0&&' · About '+info.daily+' model runs a day'}</Row>}
     {loaded&&loaded.linked.length>0&&!readOnly&&<Row action={()=>manage(true)}>{uiText("Manage all tile updates")}</Row>}
   </Section>
   <Feedback {...data}/>
   {!!loaded?.missing.length&&<p role="alert" className="hint">Unavailable schedules · {loaded.missing.join(', ')}</p>}
   {loaded&&<TileModelEditor rows={loaded.linked} profile={bot.id} protect={protect} refresh={data.reload}/>}
   {updates&&loaded&&<TileUpdates target={{page:'All Tiles',pins:loaded.pins,all:true}}
     close={()=>{manage(false);data.reload()}} protect={()=>{}} save={async()=>false} busy={false} error=""/>}
 </>
}
