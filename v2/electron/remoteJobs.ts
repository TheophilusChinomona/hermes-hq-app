import { absoluteFolder, climbs, joinFolder, plainFolder } from '../src/shared/folderPath'
import { taskRunner } from '../src/shared/taskRunner'
import {createHash} from 'node:crypto'
import {record,string} from '../src/shared/identity'
import {maskSecrets} from '../src/shared/maskSecrets'
import type { JobBlueprint,JobFields,JobRequest,JobResponse,JobRun,JobModel } from '../src/shared/jobs'
import type {GatewayHttp} from './gatewayHttp'
import {validProfile} from './connection'
import {deliveryLabel} from '../src/shared/jobExtras'

type Row=Record<string,unknown>
const rows=(value:unknown)=>Array.isArray(value)?value.map(record):[]
const texts=(value:unknown)=>Array.isArray(value)?value.map(string).filter(Boolean):[]
const safeText=(value:unknown,limit=256)=>maskSecrets(string(value)).slice(0,limit)
const validID=(id:string)=>typeof id==='string'&&/^[\w.-]{1,150}$/.test(id)&&!['unknown','.','..'].includes(id)
const changed='This job changed elsewhere. Reopen it before saving.'
const stale='This blueprint changed. Reopen Jobs to review the current template.'
const invalid='Select a valid job for this Bot.'
const fields={name:150,prompt:64000,schedule:256,deliver:256,model:256,provider:256}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
function definition(job:Row){
  return digest([...Object.keys(fields),'id','profile','created_at','skills','skill','script','base_url','repeat',
    'timezone','no_agent','monitor_script','monitor_url','enabled_toolsets','workdir','failure_deliver','context_from',
    'interpreter','fallback_providers','catch_up','grace_minutes','wrap_response','jitter_seconds'].map(k=>job[k]))
}
function runVersion(job:Row) {
  if (!job.repeat || typeof job.repeat !== 'object' || Array.isArray(job.repeat)) return definition(job)
  const repeat = { ...record(job.repeat) }
  delete repeat.completed
  return definition({ ...job, repeat })
}
function validate(data:Row,create=false){
  if(create&&['name','prompt','deliver','schedule'].some(k=>!string(data[k]).trim()))throw Error('Fill in the required fields.')
  for(const [key,value] of Object.entries(data)){
    if(!Object.hasOwn(fields,key)||typeof value!=='string'||value.length>fields[key as keyof JobFields]||value.includes('\0')
      ||(!['model','provider'].includes(key)&&!value.trim()))throw Error('A job field is invalid or too long.')
    if(maskSecrets(value)!==value)throw Error('Remove credentials from the scheduled job before saving.')
  }
}
export function cleanJob(fields:JobFields,skills:string[]=[]){
  validate(fields,true)
  if(!Array.isArray(skills)||skills.length>100||skills.some(s=>!s||safeText(s)!==s))throw Error('Check the selected skills.')
  return {...fields,skills}
}
function expose(job:Row):JobResponse{
  const s=record(job.schedule)
  const schedule=string(job.schedule)||string(s.expr)||string(s.run_at)||string(s.display)||string(job.schedule_display)
  const projected={name:string(job.name),prompt:string(job.prompt),schedule,deliver:string(job.deliver),
    model:string(job.model),provider:string(job.provider)}
  validate(Object.fromEntries(Object.entries(projected).filter(([,v])=>v)))
  const fallbacks=rows(job.fallback_providers).map(p=>({model:safeText(p.model),provider:safeText(p.provider)})).filter(p=>p.model&&p.provider)
  return {id:string(job.id),revision:definition(job),job:projected,scriptOnly:job.no_agent===true,
    hasScript:!!(job.script||job.monitor_script||job.monitor_url),timezone:safeText(job.timezone,100),
    skills:(Array.isArray(job.skills)?texts(job.skills):[string(job.skill)].filter(Boolean)).slice(0,100).map(v=>safeText(v)),
    fallbacks,canFallback:Object.hasOwn(job,'fallback_providers')||job.supports_fallback_providers===true}
}
// These starters expand locally into ordinary editable jobs. No gateway template or
// instantiate endpoint is required, and reviewing one cannot schedule anything.
const starters = [
  ['morning', 'Morning briefing', 'Summarize today’s priorities and upcoming deadlines.', '0 8 * * 1-5'],
  ['weekly', 'Weekly review', 'Summarize this week’s progress, open questions and next steps.', '0 16 * * 5'],
  ['daily', 'Daily check-in', 'Review my open tasks and highlight anything overdue.', '0 17 * * *'],
].map(([id, title, prompt, schedule]) => ({
  key: 'hq-starter-' + id, title, description: prompt, revision: 'starter:' + digest([title, prompt, schedule]),
  fields: [{ name: 'prompt', label: 'Instructions', type: 'text', default: prompt, optional: false, strict: false, options: [] }],
  schedule,
}))
const builtins = starters.map(({ schedule, ...blueprint }) => blueprint)

function templates(data:Row):JobBlueprint[]{
  return rows(data.blueprints).slice(0,100).flatMap(row=>{
    const key=string(row.key)
    if(!key||key.length>200||!string(row.title)||!Array.isArray(row.fields)||row.fields.length>100)return []
    const names=new Set<string>()
    const slots=rows(row.fields).map(f=>{
      const name=string(f.name)
      if(!/^[a-zA-Z0-9_-]{1,96}$/.test(name)||Object.hasOwn(Object.prototype,name)||names.has(name)||!string(f.label))return
      names.add(name)
      return {name,label:safeText(f.label),type:string(f.type),default:safeText(String(f.default??''),4000),
        options:texts(f.options).map(v=>safeText(v)),optional:f.optional===true,strict:f.strict===true}
    })
    if(slots.some(s=>!s))return []
    return [{key,title:safeText(row.title),description:safeText(row.description,2000),
      fields:slots.filter(s=>s!==undefined),revision:digest(row)}]
  })
}
function checkBlueprint(entry:JobBlueprint|undefined,review:{revision?:string;values:Record<string,string>}){
  if(!entry||!review.revision||entry.revision!==review.revision)throw Error(stale)
  const {values}=review
  if(Object.keys(values).some(name=>!entry.fields.some(f=>f.name===name)))throw Error(stale)
  for(const field of entry.fields){
    const value=values[field.name]??''
    if(typeof value!=='string'||value.length>4000||maskSecrets(value)!==value||(!field.optional&&!value.trim())||
      value&&field.strict&&field.options.length&&!field.options.includes(value))throw Error('Check '+field.label+'.')
  }
  return {key:entry.key,values,revision:review.revision}
}

const runStates:Record<string,string>={failed:'Failed',cancelled:'Cancelled'}
function runHistory(reply:Row,profile:string,id:string){
  const stamps=new Map<string,string>()
  const runs:JobRun[]=[]
  for(const row of rows(reply.runs).slice(0,100)){
    const rid=string(row.id)||string(row.session_id)
    if(!rid || rid.length>1024 || row.profile!=null&&row.profile!==profile)continue
    const output=rid.startsWith('cron_output:')||row.source==='cron_output'
    const prefix='cron_output:'+id+':'
    if(output&&!rid.startsWith(prefix))continue
    const stamp=rid.slice(prefix.length)
    if(output&&/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d$/.test(stamp))stamps.set(rid,stamp)
    const started=Number(row.started_at)
    const outcome=record(row.execution_outcome)
    runs.push({id:rid,session:!output,output:stamps.has(rid),started:Number.isFinite(started)?started:0,
      title:safeText(row.title,300),preview:safeText(row.preview,700),
      state:row.is_active?'Running':row.archived?'Archived':safeText(row.status,50)||runStates[string(outcome.status)]||'',
      ...(deliveryLabel(outcome.delivery_outcome)?{delivery:string(outcome.delivery_outcome)}:{})})
  }
  return {runs,stamps}
}

// The dashboard can resolve an id or human name on *another* profile. Establish
// ownership via the per-profile list first, even when the profile is "default".
export async function remoteJob(q:JobRequest,http:GatewayHttp):Promise<JobResponse>{
  const {profile}=q
  if(!validProfile(profile)||profile.toLowerCase()==='all')throw Error(invalid)
  const read=(endpoint:string,query?:Record<string,string>)=>http({profile,path:'/api/cron/'+endpoint,query,includeDefaultProfile:true})
  const write=async(endpoint:string,body:unknown,method:'POST'|'PUT'='POST',expected?:string)=>{
    const reply=await http({profile,path:'/api/cron/'+endpoint,method,body,includeDefaultProfile:true,timeout:90000})
    const id=string(reply.id)
    if(!validID(id)||expected&&id!==expected||reply.profile!=null&&reply.profile!==profile||reply.error||reply.success===false)
      throw Error('The scheduler did not confirm the change. Refresh Jobs before trying again.')
    return {id}
  }
  if(q.action==='builtins')return {blueprints:builtins}
  if(q.action==='working')return {}
  if(q.action==='catalog'){
    const [blueprints,delivery]=await Promise.allSettled([read('blueprints'),read('delivery-targets')])
    const available=blueprints.status==='fulfilled'?templates(blueprints.value):[]
    const targets:[string,string][]=[]
    const needsHome:[string,string][]=[]
    if(delivery.status==='fulfilled')for(const row of rows(delivery.value.targets)){
      const name=string(row.id)
      if(!/^(?:bot-chat:)?[\w-]{1,128}$/.test(name))continue
      if(row.home_target_set===true)targets.push([name,safeText(row.name)||name])
      else if(row.home_target_set===false)needsHome.push([name,safeText(row.name)||name])
    }
    return {targets,...(needsHome.length&&{needsHome}),...(delivery.status==='rejected'&&{targetsFailed:true as const}),blueprints:available.length?available:builtins,
      warning:blueprints.status==='rejected'?'Blueprints could not load.':undefined}
  }
  if(q.action==='blueprint'||q.action==='instantiate'){
    const item=q.action==='instantiate'?q.review:q
    if(item.revision?.startsWith('starter:')){
      if(q.action!=='blueprint')throw Error(stale)
      const starter=starters.find(s=>s.key===item.key)
      if(!starter)throw Error(stale)
      const {values}=checkBlueprint(starter,item)
      return {job:{name:starter.title,prompt:values.prompt,schedule:starter.schedule,deliver:'bot-chat',model:'',provider:''}}
    }
    const current=templates(await read('blueprints')).find(r=>r.key===item.key)
    const review=checkBlueprint(current,item)
    // This endpoint creates a real schedule. Only the second, explicit save
    // action can call it. The review step above is entirely read-only.
    if(q.action==='blueprint')return {review}
    return write('blueprints/instantiate',{blueprint:review.key,values:review.values})
  }
  if(q.action==='create')return write('jobs',cleanJob(q.fields,q.skills))
  if(q.action==='choices'){
    const list = await read('jobs')
    const choices = rows(list.items ?? list.jobs)
      .filter(job => !taskRunner(job) && job.profile === profile && validID(string(job.id)))
      .slice(0, 200)
      .map(job => ({id:string(job.id),name:safeText(job.name,150) || string(job.id),revision:runVersion(job)}))
    return {choices}
  }
  const id=q.id
  if(!validID(id))throw Error(invalid)
  const list=await read('jobs')
  const matches=rows(list.items??list.jobs).filter(row=>row.id===id&&row.profile===profile)
  if(matches.length!==1)throw Error('This job no longer exists for the selected Bot.')
  const job=matches[0]
  const endpoint='jobs/'+encodeURIComponent(id)
  if(q.action==='get')return expose(job)
  if(q.action==='update'){
    if(!q.expected||definition(job)!==q.expected)throw Error(changed)
    const updates:Row={...q.fields}
    validate(updates)
    if(job.no_agent&&(Object.keys(updates).some(k=>!['name','schedule','deliver'].includes(k))||q.fallback!==undefined))
      throw Error('Script-only jobs use their existing script instead of a model or instructions.')
    if(q.fallback!==undefined){
      if(!expose(job).canFallback)throw Error('This scheduler does not support a fallback model for one job.')
      if(q.fallback===null)updates.fallback_providers=null
      else{
        const pick:JobModel={model:q.fallback.model,provider:q.fallback.provider}
        validate(pick)
        if(!pick.model.trim()||!pick.provider.trim())throw Error('Choose a fallback model.')
        updates.fallback_providers=[pick]
      }
    }
    if(!Object.keys(updates).length)throw Error('Choose a change first.')
    return write(endpoint,{updates},'PUT',id)
  }
  if(q.action==='run'){
    if(q.expected !== undefined && runVersion(job) !== q.expected) throw Error('This schedule changed. Choose the job again.')
    if(job.manual_run_at||job.state==='running')throw Error('A run has already been requested. Refresh to check its status.')
    if(job.state==='completed'||job.state==='expired'){
      if(q.again!==true)throw Error('This job has finished. Check Jobs.')
      // It has no schedule left to pause again.
      return write(endpoint+'/trigger',undefined,'POST',id)
    }
    if(job.enabled!==false && job.state!=='paused') return write(endpoint+'/trigger',undefined,'POST',id)
    // A forced run can resume a paused schedule. Restore it even if the
    // trigger response is lost, without firing again or pausing a replacement.
    const current = async () => {
      const latest = await read('jobs')
      const owned = rows(latest.items ?? latest.jobs).filter(row => row.id === id && row.profile === profile)
      if (owned.length > 1 || (owned[0] && runVersion(owned[0]) !== runVersion(job))) throw Error(changed)
      return owned[0]
    }
    try {
      return await write(endpoint+'/trigger',undefined,'POST',id)
    } finally {
      try {
        const row = await current()
        if (row && row.state !== 'completed' && row.state !== 'expired' && (row.enabled !== false || row.state !== 'paused')) {
          await write(endpoint+'/pause',undefined,'POST',id)
          const restored = await current()
          if (restored?.enabled !== false || restored.state !== 'paused') throw Error(changed)
        }
      } catch {
        throw Error('Could not confirm the schedule is still paused. Check this job in Jobs now.')
      }
    }
  }
  if(q.action!=='runs'&&q.action!=='output')throw Error(invalid)
  const {runs,stamps}=runHistory(await read(endpoint+'/runs',{limit:'100'}),profile,id)
  if(q.action==='runs')return {runs}
  if(!('run' in q))throw Error(invalid)
  const stamp=stamps.get(q.run)
  const home=plainFolder(string(job.hermes_home))
  if(!stamp||!absoluteFolder(home)||home.startsWith('/')&&home.includes('\\')||/[\x00-\x1F]/.test(home)||climbs(home))throw Error('This run has no saved output.')
  const path=joinFolder(home,'cron','output',id,stamp+'.md')
  const file=await http({profile,path:'/api/fs/read-text',query:{path},includeDefaultProfile:true})
  if(file.binary||file.path!==path||typeof file.text!=='string')throw Error('The saved output is no longer available.')
  return {output:safeText(file.text,512000)+(file.truncated||file.text.length>512000?'\n\nPreview shortened.':'')}
}
