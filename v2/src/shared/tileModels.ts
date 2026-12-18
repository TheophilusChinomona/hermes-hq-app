import type {CronJobRow} from '../../vendor/hermes/gateway-contract.generated'
import {record,string} from './identity'
import type {AdvancedPreferences} from './sync'
import type {Tile} from './tiles'
import {jobIssue,type JobModel,type JobResponse} from './jobs'

type Applied=JobModel & {fallback?:JobModel}
export type TileChoices={primary?:JobModel;fallback?:JobModel;override?:JobModel;applied?:Applied}
export type TileModelPlan={model:JobModel;fallback?:JobModel|null;applied?:Applied}
export type TileDecision={change?:TileModelPlan;message:string;unsupported?:boolean}
export type ScheduledTile={pin:Tile;job:CronJobRow}

export const tileJobKey=(profile:string,id:string)=>profile+'|'+id
const field=(name:string)=>'hq.tileModels.'+name+'|{account}'
export function modelPick(value:unknown):JobModel|undefined{
 const row=record(value)
 const model=string(row.model).trim(),provider=string(row.provider).trim()
 if(!model||model.length>256||provider.length>256||/[\0-\x1f]/.test(model+provider))return
 return {model,provider}
}
export const modelTitle=(model?:JobModel)=>model?[model.model,model.provider].filter(Boolean).join(' · '):'Bot default'
export const samePick=(a?:JobModel,b?:JobModel)=>a&&b?a.model===b.model&&
   (!a.provider||!b.provider||a.provider.toLowerCase()===b.provider.toLowerCase()):a===b

export function tileChoices(p:AdvancedPreferences,key=''):TileChoices{
 const previous=record(p[field('applied')])[key]
 const applied=modelPick(previous)
 return {
   primary:modelPick(p[field('default')]),fallback:modelPick(p[field('fallback')]),
   override:modelPick(record(p[field('overrides')])[key]),
   applied:applied&&{...applied,fallback:modelPick(record(previous).fallback)}
 }
}
export function writeTileChoices(p:AdvancedPreferences,choices:Partial<TileChoices>,key=''){
 const out={...p}
 for(const [name,item] of [['default','primary'],['fallback','fallback'],['overrides','override'],['applied','applied']] as const){
   if(!Object.hasOwn(choices,item))continue
   const value=choices[item],id=field(name)
   if(item==='override'||item==='applied'){
     if(!key)throw Error('Choose a scheduled tile first.')
     const map={...record(p[id])}
     if(value)map[key]=value
     else delete map[key]
     if(Object.keys(map).length)out[id]=map
     else delete out[id]
   }else if(value)out[id]={...value}
   else delete out[id]
 }
 return out
}

// A manual selection in Jobs wins over account settings. Only an explicit
// per-tile choice can take it over. Clear a fallback only while it is ours.
export function modelDecision(details:JobResponse,choices:TileChoices):TileDecision{
 if(details.scriptOnly)return {message:'Script only'}
 const current=modelPick(details.job)
 const {primary,override,fallback,applied}=choices
 const owned=!!current&&!!applied&&samePick(current,applied)
 if(current&&!owned&&!override)return {message:'Keep manual model · '+current.model}
 const chosen=override||primary
 const chain=details.fallbacks??[]
 const ours=owned&&!!applied?.fallback&&chain.length===1&&samePick(applied.fallback,chain[0])
 if(!chosen&&!owned)return {message:'Bot default'}
 const selectedFallback=chosen&&fallback&&!samePick(chosen,fallback)?fallback:undefined
 const supported=details.canFallback===true
 const matches=!!selectedFallback&&chain.length===1&&samePick(selectedFallback,chain[0])
 const next=supported?(selectedFallback&&!matches?selectedFallback:!selectedFallback&&ours?null:undefined):undefined
 const unsupported=!supported&&!!selectedFallback&&!matches
 const message=(override?'Tile model · ':'')+modelTitle(chosen)+
   (next?' → '+modelTitle(next):next===null?' · Remove previous fallback':'')
 if(samePick(current,chosen)&&next===undefined)return {message,unsupported}
 return {message,unsupported,change:{
   model:chosen??{model:'',provider:''},fallback:next,
   applied:chosen&&{...chosen,...(next||ours&&matches?{fallback:selectedFallback}:{})}
 }}
}
export function savedModel(result:JobResponse,plan:TileModelPlan){
 const chain=result.fallbacks??[]
 return !!result.job&&!result.scriptOnly&&samePick(modelPick(result.job),modelPick(plan.model))&&
   (plan.fallback===undefined||(plan.fallback===null?!chain.length:chain.length===1&&samePick(chain[0],plan.fallback)))
}

export const pausedJob=(job:CronJobRow)=>job.enabled===false||job.state==='paused'
export function dailyRuns(schedule:string){
 const value=schedule.toLowerCase().trim()
 const interval=/^every\s+(\d+)\s*(m(?:in(?:ute)?s?)?|h(?:ours?)?|d(?:ays?)?)$/.exec(value)
 if(interval&&Number(interval[1]))return ({m:1440,h:24,d:1} as Record<string,number>)[interval[2][0]]/Number(interval[1])
 const parts=value.split(/\s+/)
 if(parts.length!==5||parts[3]!=='*')return
 const count=(field:string,max:number)=>{
   if(field==='*')return max
   if(/^\*\/[1-9]\d*$/.test(field))return Math.ceil(max/Number(field.slice(2)))
   if(!/^\d+(?:,\d+)*$/.test(field))return
   const numbers=new Set(field.split(',').map(Number))
   if(Math.max(...numbers)<max)return numbers.size
 }
 const minutes=count(parts[0],60),hours=count(parts[1],24)
 const week=parts[4]
 const days=week==='1-5'||week==='mon-fri'?5:count(week,7)
 const month=parts[2]==='*'?1:/^(?:[1-9]|[12]\d|3[01])$/.test(parts[2])?12/365:0
 if(days&&minutes&&hours&&month)return minutes*hours*days/7*month
}
export function tileActivity(rows:ScheduledTile[]){
 let active=0,paused=0,scripts=0,failed=0,daily=0,unknown=0
 for(const {job} of rows){
   if(job.state==='completed')continue
   if(pausedJob(job)){paused++;continue}
   active++
   if(jobIssue(job))failed++
   if(job.no_agent){scripts++;continue}
   const runs=dailyRuns(job.schedule||'')
   if(runs==null)unknown++
   else daily+=runs
 }
 return {active,paused,scripts,failed,daily:Math.round(daily),unknown}
}

// A matching prompt is a suggestion, not authority to change an unlinked job.
export function suggestedSchedule(path:string,jobs:CronJobRow[]){
 const name=path.split(/[\\/]/).pop()||''
 const stem=name.replace(/\.html?$/i,'')
 if(!stem)return
 const home=path.replace(/^\/(?:Users|home)\/[^/]+\//,'~/')
 const ranked=jobs.flatMap(job=>{
   const text=[job.prompt_preview,job.script,job.name].join('\n')
   const score=text.includes(path)||text.includes(home)?3:
     text.includes(stem+'.refresh')||text.includes(stem+'_refresh')?2:text.includes(name)?1:0
   return score&&job.state!=='completed'?[{job,score}]:[]
 }).sort((a,b)=>b.score-a.score)
 return ranked[0]?.score!==ranked[1]?.score?ranked[0].job:undefined
}
