import test from 'node:test'
import assert from 'node:assert/strict'
import {botHistory, searchMessages} from '../electron/sessionSearch'
import {searchExcerpt, searchRank, sessionMatchesText} from '../src/shared/sessionSearch'
import type { CanonicalSessionListRow } from '../vendor/hermes/gateway-contract.generated'
import type { HttpRequest } from '../electron/gatewayHttp'
import type { Ops } from '../src/shared/types'

const history = (call: HttpRequest, text = 'The hazel sample') => ({
  profile:call.profile,session_id:decodeURIComponent(call.path.split('/')[3]),
  messages:[{role:'assistant',content:text}],
})
const request={profile:'jasper',query:'hazel'}
const row=(id:string, updates:Partial<CanonicalSessionListRow>={}):CanonicalSessionListRow=>({
  id,session_id:id,source:'gui',started_at:42,title:'Index card',message_count:5,running:false,...updates,
})
type List=(request:Ops['sessions'][0])=>Promise<Ops['sessions'][1]>
const index=(stored:CanonicalSessionListRow[],live:CanonicalSessionListRow[]=[]):List=>async ({scope,profile})=>{
  assert.equal(profile,'jasper')
  return scope==='live'?{scope,sessions:live}:{scope:'stored',sessions:stored}
}

test('Bot history combines live and saved chats for one owner and pages only the saved picker', async () => {
  const saved = [row('one'), row('scheduled', { source: 'cron' }), { ...row('other'), profile: 'atlas' }]
  const live = [
    row('old', { resolved_id: 'one', running: true }), row('scheduled'), row('two', { title: 'Hazel' }),
    { ...row('foreign'), profile_name: 'atlas' }, { ...row('hidden'), hidden: true },
    { ...row('archived'), archived: true },
  ]
  const list = index(saved, live)
  const read = (query?: string) => botHistory(list, { profile: 'jasper', query })
  const page = await read()
  assert.deepEqual(page.sessions.map(r => r.resolved_id || r.id), ['one', 'scheduled', 'two'])
  assert.equal(page.sessions[0].running, true)
  assert.equal(page.sessions[1].source, 'cron')
  assert.equal((await read('hazel')).sessions.at(-1)?.title, 'Hazel')
  assert.equal((await read('other')).sessions.some(r => r.id === 'two'), false)
  const older = await botHistory(async q => {
    assert.deepEqual(q, { ...request, scope: 'stored', cursor: 'older' })
    return { scope: 'stored', sessions: [row('three')], next_cursor: 'next' }
  }, { ...request, cursor: 'older' })
  assert.equal(older.next_cursor, 'next')
  assert.deepEqual(older.sessions.map(r => r.id), ['three'])
})

test('Bot history keeps saved conversations when the live picker is unavailable', async () => {
  const page = await botHistory(async ({ scope }) => {
    if (scope === 'live') throw Error('Unavailable')
    return { scope: 'stored', sessions: [row('one')] }
  }, request)
  assert.deepEqual(page.sessions, [row('one')])
})

test('the original live ID opens the saved continuation only once', async () => {
  const list = index([row('prior', { resolved_id: 'current' })], [row('prior', { running: true, resolved_id: null })])
  const page = await botHistory(list, { profile: 'jasper' })
  assert.equal(page.sessions.length, 1)
  assert.equal(page.sessions[0].resolved_id, 'current')
  assert.equal(page.sessions[0].running, true)
})

test('full-text matches need an exact visible Bot and session, including a live conversation and an older branch', async()=>{
  const remote=(id:string)=>({session_id:id,snippet:'The >>>hazel<<< sample',profile:'jasper'})
  const lookedUp:string[]=[]
  const active=row('active',{title:'The live chat',preview:'Last reply',running:true})
  const main=row('main',{source:'cron'})
  const result=await searchMessages(async call=>{
    assert.equal(call.profile,'jasper')
    assert.equal(call.includeDefaultProfile,true)
    if (call.path.endsWith('/messages')) return history(call)
    assert.equal(call.path,'/api/sessions/search')
    assert.deepEqual(call.query,{q:'hazel',limit:'20'})
    return {results:[
      {...remote('wrong'),profile:'atlas'},
      {...remote('cross'),profile_name:'atlas'},
      {...remote('hidden'),hidden:true},
      {...remote('archived'),archived:true},
      {...remote('tool'),role:'tool'},
      {...remote('conflict'),id:'other'},
      remote('main'),remote('active'),remote('active'),remote('branch'),remote('stale'),remote('absent'),
    ]}
  }, async q=>{
    if(q.query){
      lookedUp.push(q.query)
      if(q.query==='branch')return {scope:'stored',sessions:[row('root',{resolved_id:'branch'})]}
      if(q.query==='stale')return {scope:'stored',sessions:[row('stale',{resolved_id:'different'})]}
      return {scope:'stored',sessions:[row('absent-copy')]}
    }
    return index([main],[active,row('main')])(q)
  },request)
  assert.equal(result.partial,false)
  assert.deepEqual(lookedUp.sort(),['absent','branch','stale'])
  assert.deepEqual(result.matches.map(m=>m.row.resolved_id||m.row.id),['main','active','branch'])
  assert.equal(result.matches[0].row.source,'cron')
  assert.equal(result.matches[1].row.preview,'Last reply')
  assert.equal(result.matches[1].excerpt,'The hazel sample')
  assert.equal(active.preview,'Last reply')
})

test('stored chat search matches the spoken words but never the memo path', async () => {
  const content = 'MEDIA:"/fixture/voice-memo.wav"\n\nVoice memo transcript: The hazel sample.\nBring two.'
  const service = async (call: HttpRequest) => call.path.endsWith('/messages')
    ? { ...history(call), messages: [{ role: 'user', content }] }
    : { results: [{ session_id: 'main' }] }
  const list = index([row('main')])
  const result = await searchMessages(service, list, request)
  assert.equal(result.matches[0].excerpt, 'The hazel sample. Bring two.')
  assert.deepEqual((await searchMessages(service, list, { ...request, query: 'voice-memo.wav' })).matches, [])
})

test('missing full-text service keeps local preview, lineage, folder and title matches without a false success',async()=>{
  const rows=[
    row('preview',{preview:'A hazel shelf'}),row('lineage',{resolved_id:'hazel-new'}),
    row('folder',{cwd:'/Studio/Hazel'}),row('title',{title:'Hazel boxes'}),row('unrelated'),
  ]
  for(const data of [undefined,{unexpected:[]},{results:'wrong shape'}]){
    const response=await searchMessages(async()=>{
      if(!data)throw Error('no message index')
      return data
    },index(rows),request)
    assert.ok(response.partial)
    assert.deepEqual(response.matches.map(m=>m.row.id),['preview','lineage','folder','title'])
    assert.ok(response.matches.every(m=>m.excerpt===''))
  }
  assert.ok(sessionMatchesText(rows[4],'Jasper','Jasper'))
})

test('message search bounds the query and older result checks and retains partial evidence',async()=>{
  let contacts=0
  for(const query of ['  ','x'.repeat(201)]){
    await assert.rejects(searchMessages(async()=>{++contacts;return {}},async()=>{++contacts;throw Error()},{...request,query}))
  }
  assert.equal(contacts,0)
  const results=Array.from({length:80},(_,i)=>({session_id:'s'+i,snippet:'a hazel box'}))
  let active=0,highest=0
  const response=await searchMessages(async call=>call.path.endsWith('/messages') ? history(call) : {results},async q=>{
    if(!q.query)return index([])(q)
    highest=Math.max(highest,++active)
    ++contacts
    await new Promise(resolve=>setImmediate(resolve))
    --active
    if(q.query==='s5')throw Error('reconnecting')
    return index([row(q.query)])(q)
  },request)
  assert.equal(contacts,20)
  assert.equal(highest,2)
  assert.equal(response.partial,true)
  assert.equal(response.matches.length,19)
})

test('plain message excerpts retain the match, remove tool payloads and never replace a conversation preview',()=>{
  assert.equal(searchExcerpt('  8│ **A >>>hazel<<< shelf**\n@file:'+'\u0060'+'/.hermes/private.txt'+'\u0060','hazel'),'A hazel shelf')
  assert.equal(searchExcerpt('{"tool_call_id":"a","arguments":{"key":"hidden"}}','key'),'')
  assert.equal(searchExcerpt('[System: something invisible]','system'),'')
  const long=searchExcerpt('📚'.repeat(220)+' hazel dye for room 12 '+'c'.repeat(200),'hazel')
  assert.ok(Array.from(long).length<=140)
  assert.match(long,/^….+hazel dye.+…$/u)
  assert.doesNotMatch(long,/\p{Surrogate}/u)
  assert.ok(searchRank('hazel dye','Hazel DYE',18)<searchRank('hazel dye','hazel',0))
  assert.ok(searchRank('hazel dye','only dye',18)<searchRank('hazel dye','unrelated',0))
})

test('archived full-text results require a separate archive receipt and keep the restore-only action',async()=>{
  const hits=['old','stale','visible','hidden'].map(id=>({session_id:id,archived:true,snippet:'a hazel shelf'}))
  const service=async(call:HttpRequest)=>call.path.endsWith('/messages') ? history(call) : {results:hits}
  let archiveReads=0
  const list:List=async q=>{
    if(q.scope==='archived'){
      ++archiveReads
      return index([row('old'),Object.assign(row('hidden'),{hidden:true})])(q)
    }
    return index([row('visible')])(q)
  }
  assert.deepEqual((await searchMessages(service,list,request)).matches,[])
  assert.equal(archiveReads,0)
  for(const selection of [{includeArchived:true},{scope:'archived' as const}]){
    const result=await searchMessages(service,list,{...request,...selection})
    assert.equal(result.partial,false)
    assert.deepEqual(result.matches.map(hit=>[hit.row.id,hit.archived]),[['old',true]])
  }
  const lost=await searchMessages(service,async q=>{
    if(q.scope==='archived')throw Error('Offline')
    return list(q)
  },{...request,includeArchived:true})
  assert.equal(lost.partial,true)
  assert.deepEqual(lost.matches,[])
})

test('message text cannot bypass a Pinned or Unread filter or substitute a different profile',async()=>{
  for(const scope of ['pinned','unread'] as const){
    const hits=['eligible','ordinary','other','hidden'].map(session_id=>({session_id,snippet:'a hazel shelf'}))
    const list:List=async q=>{
      assert.equal(q.scope,scope)
      return index([
        Object.assign(row('eligible'),{[scope]:true}),row('ordinary'),
        Object.assign(row('other'),{[scope]:true,profile:'atlas'}),
        Object.assign(row('hidden'),{[scope]:true,hidden:true}),
      ])(q)
    }
    const result=await searchMessages(async call=>call.path.endsWith('/messages') ? history(call) : {results:hits},list,{...request,scope})
    assert.deepEqual(result.matches.map(hit=>hit.row.id),['eligible'])
  }
})

test('a truncated index hit cannot reveal hidden analysis, redacted bodies, tool data or mismatched history',async()=>{
  const results=['analysis','raw','tool','filtered','mismatch','public','older','broken'].map(session_id=>({
    session_id,profile:'jasper',role:'assistant',snippet:'...SECRET >>>hazel<<< fragment...',
  }))
  const heard:string[]=[]
  const response=await searchMessages(async call=>{
    if(call.path==='/api/sessions/search')return {results}
    const page=history(call)
    const id=page.session_id
    heard.push(id)
    assert.equal(call.query?.inline_images,'false')
    assert.equal(call.query?.include_compacted,'true')
    if (id==='mismatch')return {...page,profile:'scout'}
    if (id==='raw')return {...page,messages:[{role:'assistant',content:'hazel',display_content:'A public note'}]}
    if (id==='filtered')return history(call,'<think>hazel</think>Safe response')
    if (id==='tool')return {...page,messages:[{role:'tool',content:'hazel'},{role:'assistant',content:'hazel',display_kind:'failed_turn'}]}
    if (id==='analysis')return {...page,messages:[{role:'assistant',content:'hazel',channel:'analysis'}]}
    if (id==='public')return history(call,'<think>SECRET</think>The visible **hazel** answer.')
    if (id==='older' && call.query?.before_cursor==='earlier')return history(call,'A hazel cabinet.')
    return {...history(call,'Nothing visible here.'),pagination:{has_more:true,next_cursor:'earlier'}}
  },index(results.map(r=>row(r.session_id))),request)
  assert.equal(response.partial,true)
  assert.deepEqual(response.matches.map(r=>[r.row.id,r.excerpt]),[['public','The visible hazel answer.'],['older','A hazel cabinet.']])
  assert.doesNotMatch(JSON.stringify(response),/SECRET|fragment|>>>/)
  assert.equal(heard.filter(id=>id==='broken').length,2)
})

test('a code name in backticks is found as it was written',()=>{
  for(const query of ['__init__','__init__.py','init.py'])
    assert.equal(searchExcerpt('Edit `__init__.py` next.',query),'Edit __init__.py next.')
  assert.equal(searchExcerpt('Edit `__init__.py` next.','main.py'),'')
  assert.equal(searchExcerpt('Pass `**kwargs` on.','**kwargs'),'Pass **kwargs on.')
  assert.equal(searchExcerpt('Keep **both** words.','both'),'Keep both words.')
})

test('a chat matches its own preview with or without the marks in a code name', () => {
  const chat = row('main', { preview: 'Edit `__init__.py` next, pass `**kwargs`.' })
  for (const query of ['__init__.py', 'init.py', '**kwargs', 'pass kwargs']) assert.ok(sessionMatchesText(chat, query), query)
  assert.equal(sessionMatchesText(chat, 'missing'), false)
  // OpenClaw rows and archived lists arrive already cleaned.
  const cleaned = row('main', { preview: 'Edit __init__.py next, then ps aux | grep and handlers[name](event).' })
  for (const query of ['__init__.py', 'init.py', 'aux | grep', 'handlers[name]']) assert.ok(sessionMatchesText(cleaned, query), query)
})
