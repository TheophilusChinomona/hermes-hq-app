import assert from 'node:assert/strict'
import test from 'node:test'
import {remoteJob} from '../electron/remoteJobs'
import type { GatewayHttp, HttpRequest } from '../electron/gatewayHttp'
import {unchangedJob} from '../src/shared/jobs'

const profile='default'
const id='weekly'
const job={profile,id,name:'Open studio',schedule:{expr:'0 9 * * 1'},deliver:'local',enabled:true,prompt:'',
  no_agent:true,script:'studio.py',timezone:'Europe/Paris',enabled_toolsets:[],hermes_home:'/srv/default',repeat:4}
const outputID='cron_output:weekly:2026-12-12_11-00-02'

test('profile list establishes the exact job owner before edits, runs, history or output',async()=>{
  const service:GatewayHttp=async q=>{
    assert.equal(q.profile,'default')
    assert.equal(q.includeDefaultProfile,true)
    assert.equal(q.path,'/api/cron/jobs')
    assert.equal(q.method,undefined)
    return {items:[{...job,profile:'other'},{...job,name:id,id:'unrelated'}]}
  }
  for(const action of ['get','runs','run'] as const)await assert.rejects(remoteJob({profile,action,id},service),/no longer exists/)
  await assert.rejects(remoteJob({profile:'all',id,action:'get'},service),/valid job/)
  await assert.rejects(remoteJob({profile,id:'../studio',action:'get'},service),/valid job/)
})
test('script-only jobs keep execution, repeat, time zone and zero tools. A concurrent edit is rejected.',async()=>{
  const writes:HttpRequest[]=[]
  let current={...job}
  const http:GatewayHttp=async q=>{
    if(!q.method)return {items:[current]}
    writes.push(q)
    return current
  }
  const read=await remoteJob({action:'get',profile,id},http)
  assert.equal(read.scriptOnly,true)
  assert.equal(read.timezone,job.timezone)
  assert.equal(read.job?.schedule,job.schedule.expr)
  assert(!JSON.stringify(read).includes(job.hermes_home))
  const edit={action:'update' as const,profile,id,expected:read.revision!,fields:{name:'Open workshop'}}
  await assert.rejects(remoteJob({...edit,fields:{prompt:'Replace the script'}},http),/Script-only/)
  await remoteJob(edit,http)
  assert.equal(writes.length,1)
  assert.equal(writes[0].path,'/api/cron/jobs/weekly')
  assert.equal(writes[0].method,'PUT')
  assert.deepEqual(writes[0].body,{updates:{name:'Open workshop'}})
  current={...job,script:'new.py'}
  await assert.rejects(remoteJob(edit,http),/changed elsewhere/)
  assert.equal(writes.length,1)
})
test('only the requested fallback is sent, and unsupported schedulers keep their defaults',async()=>{
  const writes:HttpRequest[]=[]
  const active={...job,script:null,prompt:'Check calendar',no_agent:false}
  let supports=true
  const http:GatewayHttp=async q=>{
    if(!q.method)return {items:[supports?{...active,fallback_providers:[]}:active]}
    writes.push(q)
    return active
  }
  const fallback={provider:'studio',model:'summer'}
  const read=()=>remoteJob({action:'get',profile,id},http)
  const change={action:'update' as const,profile,id,fields:{},fallback}
  await remoteJob({...change,expected:(await read()).revision!},http)
  assert.deepEqual(writes[0].body,{updates:{fallback_providers:[fallback]}})
  supports=false
  await assert.rejects(remoteJob({...change,expected:(await read()).revision!},http),/does not support/)
  assert.equal(writes.length,1)
})
test('reviewing or rejecting a changed template never creates a schedule',async()=>{
  const template={key:'agenda',title:'Agenda',fields:[{name:'time',label:'Time',type:'time'},
    {name:'deliver',label:'Where',type:'enum',options:['local'],strict:true}]}
  const writes:HttpRequest[]=[]
  const http:GatewayHttp=async q=>{
    if(!q.method)return q.path.endsWith('/blueprints')?{blueprints:[template]}:
      {targets:[{id:'studio',home_target_set:true},{id:'other',home_target_set:false}]}
    writes.push(q)
    return job
  }
  const {blueprints,targets}=await remoteJob({profile,action:'catalog'},http)
  assert.deepEqual(targets,[['studio','studio']])
  const values={time:'11:45',deliver:'local'}
  const input={profile,action:'blueprint' as const,key:'agenda',revision:blueprints![0].revision,values}
  await assert.rejects(remoteJob({...input,values:{}},http),/Time/)
  await assert.rejects(remoteJob({...input,values:{...values,deliver:'missing'}},http),/Where/)
  const {review}=await remoteJob(input,http)
  assert(review)
  assert.equal(writes.length,0)
  template.title='Different schedule'
  await assert.rejects(remoteJob({profile,action:'instantiate',review},http),/changed/)
  assert.equal(writes.length,0)
  template.title='Agenda'
  await remoteJob({profile,action:'instantiate',review},http)
  assert.equal(writes.length,1)
  assert.deepEqual(writes[0].body,{blueprint:'agenda',values})
  assert.equal(writes[0].path,'/api/cron/blueprints/instantiate')
})
test('history opens only known files in the original profile and does not send an uncertain run twice',async()=>{
  const calls:HttpRequest[]=[]
  const http:GatewayHttp=async q=>{
    calls.push(q)
    if(q.path==='/api/cron/jobs')return {items:[job]}
    if(q.path.endsWith('/runs'))return {runs:[{id:'primary',profile},{id:'secondary',profile:'other'},
      {id:outputID},{id:'cron_output:studio:2026-12-12_11-00-02'},{id:'cron_output:weekly:latest'}]}
    if(q.path.endsWith('/trigger'))throw Error('request timed out')
    assert.equal(q.path,'/api/fs/read-text')
    return {path:q.query?.path,text:'Success\nAuthorization: sensitive'}
  }
  const {runs}=await remoteJob({profile,action:'runs',id},http)
  assert.deepEqual(runs?.map(r=>[r.id,r.output,r.session]),[['primary',false,true],[outputID,true,false],['cron_output:weekly:latest',false,false]])
  const request={profile,id,action:'output' as const,run:outputID}
  await assert.rejects(remoteJob({...request,run:outputID+'../secret'},http),/no saved output/)
  const {output}=await remoteJob(request,http)
  assert.match(output!,/Success/)
  assert(!output!.includes('sensitive'))
  assert.deepEqual(calls.filter(q=>q.path==='/api/fs/read-text').map(q=>q.query),[{path:'/srv/default/cron/output/weekly/2026-12-12_11-00-02.md'}])
  await assert.rejects(remoteJob({profile,id,action:'run'},http),/timed out/)
  assert.equal(calls.filter(q=>q.method==='POST').length,1)
})
test('jobs with the same label, ambiguous identities and changed links do not satisfy a pending confirmation',()=>{
  const row={job_id:'room',name:'Studio',enabled:true}
  const replacement={...row,job_id:'gallery'}
  assert.throws(()=>unchangedJob(row,[replacement]))
  assert.throws(()=>unchangedJob(row,[row,row]))
  assert.throws(()=>unchangedJob(row,[{...row,enabled:false}]))
  assert.throws(()=>unchangedJob(row,[{...row,schedule:'every 2h'}]))
  assert.equal(unchangedJob(row,[replacement,row]),row)
})

test('a shortcut binds its job to a profile and the full definition but survives repeat progress',async()=>{
  const current={...job,prompt:'Review '.repeat(100),repeat:{times:30,completed:0}}
  const writes:HttpRequest[]=[]
  const http:GatewayHttp=async q=>{
    if(!q.method)return {items:[current,{...current,profile:'someone-else'}]}
    writes.push(q)
    return current
  }
  const {choices}=await remoteJob({profile,action:'choices'},http)
  assert.equal(choices?.length,1)
  assert(!JSON.stringify(choices).includes('Review'))
  assert(!JSON.stringify(choices).includes('studio.py'))
  const expected=choices![0].revision
  const run=()=>remoteJob({profile,id,action:'run',expected},http)
  current.prompt+='New instructions.'
  await assert.rejects(run,/schedule changed/)
  assert.equal(writes.length,0)
  current.prompt=job.prompt+'Review '.repeat(100)
  current.repeat.completed++
  assert.equal((await run()).id,id)
  assert.equal(writes.length,1)
  current.repeat.times++
  await assert.rejects(run,/schedule changed/)
  assert.equal(writes.length,1)
})

test('Run once restores the same paused job after a success or a lost reply and never repeats a trigger', async () => {
  for (const mode of ['success', 'lost', 'completed', 'already paused', 'replaced', 'pause refused', 'unconfirmed']) {
    const writes: string[] = []
    let row = { ...job, enabled: false, state: 'paused' }
    const http: GatewayHttp = async q => {
      assert.equal(q.profile, profile)
      assert.equal(q.includeDefaultProfile, true)
      if (!q.method) return { items: [row, { ...row, profile: 'other' }] }
      assert.equal(q.method, 'POST')
      writes.push(q.path)
      if (q.path === '/api/cron/jobs/weekly/trigger') {
        if (mode !== 'already paused') row = { ...row, enabled: true, state: 'scheduled' }
        if (mode === 'lost') throw Error('Lost the run reply')
        if (mode === 'completed') row = { ...row, enabled: false, state: 'completed' }
        if (mode === 'replaced') row = { ...row, name: 'Someone else' }
        return row
      }
      assert.equal(q.path, '/api/cron/jobs/weekly/pause')
      if (mode === 'pause refused') throw Error('denied')
      if (mode !== 'unconfirmed') row = { ...row, enabled: false, state: 'paused' }
      return row
    }
    const expected = (await remoteJob({ profile, action: 'choices' }, http)).choices![0].revision
    const result = remoteJob({ profile, id, action: 'run', expected }, http)
    if (mode === 'lost') await assert.rejects(result, /Lost the run reply/)
    else if (['replaced', 'pause refused', 'unconfirmed'].includes(mode)) await assert.rejects(result, /still paused/)
    else assert.equal((await result).id, id)
    const pause = !['already paused', 'completed', 'replaced'].includes(mode)
    assert.deepEqual(writes, ['/api/cron/jobs/weekly/trigger', ...(pause ? ['/api/cron/jobs/weekly/pause'] : [])], mode)
    if (['success', 'lost', 'already paused'].includes(mode)) assert.equal(row.enabled, false)
  }
})
