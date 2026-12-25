import assert from 'node:assert/strict'
import test from 'node:test'
import { LinkedChats, type LinkedClient } from '../electron/linkedChat'
import { conversationClient } from '../electron/conversationClient'
import { GatewaySourceBroker } from '../electron/gatewaySourceBroker'
import { emptyThread } from '../src/shared/messages'
import { linkedDraftKey, type LinkedRequest, type LinkedSource, type LinkedView } from '../src/shared/linkedBots'
import type { Bot, DesktopEvent } from '../src/shared/types'

function fixture() {
  const sources = ['A', 'B'].map(id => ({id, name:'Jasper', generation:'1', permissions:'write',
    read:async () => ({state:'online' as const, bots:[]}), close() {}}))
  const broker = new GatewaySourceBroker(() => sources)
  const saved: LinkedSource[] = sources.map(s => ({id:s.id, name:s.id, all:false,
    bots:[{profile:'jasper', name:'Jasper', individual:true}]}))
  const calls: {source:string; operation:string; input?:unknown}[] = []
  const emits = new Map<string, (event: DesktopEvent) => void>()
  let beforeSend = async () => {}
  const chats = new LinkedChats('window', {read:() => saved, save() {}}, async () => sources.map(s => ({id:s.id, name:s.id,
    state:'online' as const, bots:[{profile:'jasper', name:'Jasper', unread:0, working:false}]})),
    (id, emit) => conversationClient(broker, 'account-' + id, id, (source, check): LinkedClient => {
      emits.set(source, emit)
      const log = (operation: string, input?: unknown) => { check(); calls.push({source, operation, input}) }
      return {
        hermes:true,
        http:async input => { log('http',input); return {} },
        roster:async () => [{id:'jasper', name:'Jasper'} as Bot],
        mainSession:async () => 'same-session',
        open:async input => { log('history', input); return {...emptyThread('jasper'), sid:'same-session', storedId:'same-session', generation:1} },
        sessions:async () => { log('sessions'); return {scope:'stored', sessions:[]} },
        send:async (input, _assigned, upload) => {
          await beforeSend(); upload.commit(); log('send', input)
          return {sid:'same-session', status:'started', run:input.id}
        },
        supportsSide:()=>true,
        side:async () => { throw Error('No side chat requested.') },
        stop:async (...input) => { log('stop', input) },
        answer:async input => { log('answer', input) },
        model:async input => { log('model', input) },
        pick:async () => { log('pick'); return [] },
        save:async (...input) => { log('save', input) },
        close() {},
      }
    }), () => false, () => {})
  async function open(id: string, token = id) {
    await chats.list({})
    return (await chats.request({action:'open', id, profile:'jasper', token}))!
  }
  const request = (view: LinkedView, action: object, token = 'B') => chats.request({
    ...action, token, owner:view.owner, scope:view.scope,
  } as LinkedRequest)
  return {sources, chats, calls, emits, open, request, setBeforeSend(fn: () => Promise<void>) {beforeSend = fn}}
}

test('two Jasper bots with identical session IDs: send, stop, approval, attach, history and model reach B only', async () => {
  const f = fixture()
  await f.open('A')
  const view = await f.open('B')
  f.calls.length = 0
  await f.request(view, {action:'read'})
  await f.request(view, {action:'pick'})
  await f.request(view, {action:'model', change:{action:'model', model:'fictional', provider:'fixture'}})
  const sent = (await f.request(view, {action:'send', text:'For Jasper B only'}))!
  await f.request(sent, {action:'stop'})
  f.emits.get('B')!({kind:'request', profile:'jasper', sid:'same-session', request:{
    id:'approval', type:'approval', title:'Review fictional action', detail:'fixture', choices:['once','deny'],
    generation:1, frame:'frame', rpc:true,
  }} as DesktopEvent)
  // Read the current projected approval without granting it.
  const reviewed = (await f.request(sent, {action:'sessions'}))!
  assert.ok(reviewed.approval)
  await f.request(reviewed, {action:'answer', ticket:reviewed.approval.ticket, value:'deny'})
  assert.deepEqual(f.calls.map(c => [c.source,c.operation]), [
    ['B','history'],['B','pick'],['B','model'],['B','send'],['B','stop'],['B','sessions'],['B','answer'],
  ])
  f.chats.close()
})

test('an in-flight B send keeps its owner when display title changes; no request reaches A', async () => {
  const f = fixture()
  const view = await f.open('B')
  f.calls.length = 0
  f.setBeforeSend(async () => { f.sources[1].name = 'Another title' })
  await f.request(view, {action:'send', text:'Still B'})
  assert.equal(f.calls.filter(c => c.operation === 'send').length, 1)
  assert.ok(f.calls.every(c => c.source === 'B'))
  f.chats.close()
})

test('selection changes mid-send cancel before commit rather than rerouting to the newly selected Jasper', async () => {
  const f = fixture()
  const view = await f.open('B')
  f.calls.length = 0
  f.setBeforeSend(async () => { await f.open('A') })
  await assert.rejects(f.request(view, {action:'send', text:'Never A'}), /changed/)
  assert.equal(f.calls.filter(c => c.operation === 'send').length, 0)
  f.chats.close()
})

test('missing, forged or stale owner identities reject every operation before the adapter', async () => {
  for (const action of [{action:'send',text:'No'}, {action:'stop'}, {action:'answer',ticket:'old',value:'deny'},
    {action:'read'}, {action:'pick'}, {action:'model',change:{action:'model',model:'fake',provider:'fixture'}}]) {
    const f = fixture()
    const view = await f.open('B')
    f.calls.length = 0
    await assert.rejects(f.request({...view,owner:undefined}, action), /changed/)
    await assert.rejects(f.request({...view,owner:{...view.owner!,account:'account-A'}}, action), /changed/)
    f.sources[1].generation = '2'
    await assert.rejects(f.request(view, action), /changed/)
    assert.deepEqual(f.calls, [])
    f.chats.close()
  }
})

test('returning A → B → A cannot revive a previous conversation handle', async () => {
  const f = fixture()
  const old = await f.open('A', 'old-A')
  await f.open('B')
  await f.open('A', 'new-A')
  f.calls.length = 0
  await assert.rejects(f.request(old, {action:'send',text:'Stale A'}, 'old-A'), /changed/)
  assert.deepEqual(f.calls, [])
  f.chats.close()
})

test('changed permissions and source removal revoke an already-open Jasper, without a fallback', async () => {
  for (const change of ['permission','remove'] as const) {
    const f = fixture()
    const view = await f.open('B')
    f.calls.length = 0
    if (change === 'permission') f.sources[1].permissions = 'read'
    else f.sources.pop()
    assert.doesNotThrow(()=>f.chats.accessChanged('B'))
    await assert.rejects(f.request(view, {action:'pick'}), /changed/)
    await assert.rejects(f.request(view, {action:'send',text:'No fallback'}), /changed/)
    assert.deepEqual(f.calls, [])
    f.chats.close()
  }
})

test('draft keys isolate account, bot and session while surviving connection generations', () => {
  const owner = {account:'account-B', bot:'jasper', session:'same-session', generation:'1'}
  const key = linkedDraftKey(owner)
  assert.notEqual(key, linkedDraftKey({...owner, account:'account-A'}))
  assert.notEqual(key, linkedDraftKey({...owner, bot:'another'}))
  assert.notEqual(key, linkedDraftKey({...owner, session:'another'}))
  assert.equal(key, linkedDraftKey({...owner, generation:'2'} as typeof owner))
})

test('linked viewing validates the main-issued owner, token, scope and saved chat before HTTP', async () => {
  const f=fixture()
  const view=await f.open('B')
  const q={profile:'jasper',session:'same-session',linked:{token:'B',scope:view.scope,owner:view.owner!}}
  const bound=f.chats.viewing(q)
  assert.equal(bound.current(),true)
  f.calls.length=0
  await bound.http({profile:'default',method:'PUT',path:'/api/plugins/hermes-hq-push/viewing/fixture'})
  assert.deepEqual(f.calls.map(c=>[c.source,c.operation]),[['B','http']])
  for(const changed of [{...q,profile:'scout'},{...q,session:'other'},
    {...q,linked:{...q.linked,token:'A'}},{...q,linked:{...q.linked,scope:'stale'}},
    {...q,linked:{...q.linked,owner:{...q.linked.owner,account:'account-A'}}}])
    assert.throws(()=>f.chats.viewing(changed),/changed/)
  f.sources[1].generation='replacement'
  assert.equal(bound.current(),false)
  assert.equal(bound.owner('jasper'),undefined)
  await assert.rejects(bound.http({profile:'default',method:'PUT',path:'/api/plugins/hermes-hq-push/viewing/fixture'}),/changed/)
  assert.equal(f.calls.length,1)
  f.chats.close()
})
