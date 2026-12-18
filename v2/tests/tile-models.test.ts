import {test} from 'node:test'
import assert from 'node:assert/strict'
import {modelDecision,savedModel,tileChoices,tileJobKey,writeTileChoices,tileActivity,suggestedSchedule,dailyRuns} from '../src/shared/tileModels'
import {allowedSetting} from '../src/shared/sync'
import type {JobResponse} from '../src/shared/jobs'
import type {Tile} from '../src/shared/tiles'

const a={model:'draft',provider:'fixture'}
const b={model:'review',provider:'fixture'}
const c={model:'polish',provider:'second'}
const details=(pin?:typeof a,...fallbacks:(typeof a)[]):JobResponse=>({
    job:{name:'Agenda',schedule:'0 8 * * *',prompt:'Prepare the agenda',deliver:'local',model:'',provider:'',...pin},canFallback:true,fallbacks
})

test('tile model settings use native sync keys with separate owners and preserve unrelated values',()=>{
  const one=tileJobKey('jasper','hourly'),two=tileJobKey('atlas','hourly')
  let p=writeTileChoices({'hqn.appearance':'dark'},{primary:a,fallback:b})
  p=writeTileChoices(p,{override:c,applied:{...c,fallback:b}},one)
  assert(Object.keys(p).every(allowedSetting))
  assert.equal(p['hqn.appearance'],'dark')
  assert.deepEqual(tileChoices(p,one),{primary:a,fallback:b,override:c,applied:{...c,fallback:b}})
  assert.deepEqual(tileChoices(p,two),{primary:a,fallback:b,override:undefined,applied:undefined})
  p=writeTileChoices(p,{primary:undefined,fallback:undefined})
  assert.deepEqual(tileChoices(p,one).override,c)
  p=writeTileChoices(p,{override:undefined,applied:undefined},one)
  assert.deepEqual(p,{'hqn.appearance':'dark'})
})
test('manual selections, script-only jobs and changes by another client survive gateway-wide updates',()=>{
  assert.equal(modelDecision({...details(),scriptOnly:true},{override:b}).change,undefined)
  assert.equal(modelDecision(details(c),{primary:a,fallback:b}).change,undefined)
  assert.equal(modelDecision(details(c),{primary:a,applied:b}).change,undefined)
  const plan=modelDecision(details(c),{primary:b,override:a,fallback:c}).change!
  assert.deepEqual(plan.model,a)
  assert.deepEqual(plan.fallback,c)
  assert(!savedModel(details(c),plan))
  assert(!savedModel(details(a,b),plan))
  assert(savedModel(details(a,c),plan))
  assert.equal(modelDecision(details(a,c),{primary:b,override:a,fallback:c,applied:plan.applied}).change,undefined)
  assert.deepEqual(modelDecision(details(a,c),{primary:b,applied:plan.applied}).change?.fallback,null)
  assert.equal(modelDecision(details(a,b),{primary:b,applied:plan.applied}).change?.fallback,undefined)
  assert.equal(modelDecision(details(c),{applied:plan.applied}).change,undefined)
  assert.deepEqual(modelDecision(details(a,c),{applied:plan.applied}).change?.model,{model:'',provider:''})
})
test('unsupported fallbacks are reported and never recorded or retried as successful',()=>{
 const result=modelDecision({...details(),canFallback:false},{primary:a,fallback:b})
 assert.equal(result.unsupported,true)
 assert.equal(result.change?.applied?.fallback,undefined)
 assert.equal(result.change?.fallback,undefined)
 assert.equal(modelDecision(details(),{primary:a,fallback:a}).change?.fallback,undefined)
 assert.equal(modelDecision(details(),{fallback:b}).change,undefined)
})
test('tile activity excludes paused, completed and script-only model runs and marks unknown schedules',()=>{
 assert.equal(dailyRuns('*/10 * * * *'),144)
 assert.equal(dailyRuns('0 8 * * 1-5'),5/7)
 assert.equal(dailyRuns('15 8,12 * * *'),2)
 assert.equal(dailyRuns('every 30m'),48)
 const pin={} as Tile
 const job={job_id:'1',schedule:'0 * * * *'}
 const jobs=[job,{...job,enabled:false},{...job,state:'completed'},{...job,no_agent:true},{...job,schedule:'unknown',last_error:'Retry'}]
 assert.deepEqual(tileActivity(jobs.map(job=>({pin,job}))),{active:3,failed:1,paused:1,scripts:1,daily:24,unknown:1})
})
test('one clear owner-matched file or script is suggested, ambiguity never selects a schedule',()=>{
 const list=[{job_id:'a',name:'agenda.html'},{job_id:'b',script:'agenda.refresh.py'}]
 assert.equal(suggestedSchedule('/Studio/agenda.html',list)?.job_id,'b')
 assert.equal(suggestedSchedule('/Studio/agenda.html',[...list,{job_id:'c',script:'agenda_refresh.py'}]),undefined)
 assert.equal(suggestedSchedule('/Studio/agenda.html',[])?.job_id,undefined)
})
