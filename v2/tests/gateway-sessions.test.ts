import test from 'node:test'
import assert from 'node:assert/strict'
import {GatewaySessions,readGatewaySessions} from '../electron/gatewaySessions'
import {ReadBudget} from '../electron/gatewaySourceBroker'
import {allowsRead} from '../src/shared/readOnly'

function fixture() {
  const bots = ['main','other'].map(profile=>({profile,name:'Jasper',working:false,unread:0}))
  const grants = new Map([['a',true],['b',true]])
  let incarnation = '1'
  const directory = new GatewaySessions((id,pages)=>grants.has(id) ? {
    id, name:id, incarnation, bots, writable:grants.get(id)!, claw:false, permits:()=>true,
    read: current=>readGatewaySessions(bots,pages,current,()=>undefined,async(profile,cursor)=>{
      const row = {id:'same',session_id:'same',title:id+profile,message_count:3,started_at:10,source:'desktop',running:false}
      return {scope:'stored',sessions:cursor ? [{...row,id:'older',session_id:'older'}] :
        [row,{...row,id:'hidden',session_id:'hidden',source:'internal'}], next_cursor:cursor?undefined:'page2'}
    }),
  } : undefined,new ReadBudget())
  return {directory,grants,reconnect(){incarnation='2'}}
}

test('merged sessions retain gateway and profile across identical IDs, pagination and all actions',async()=>{
  const {directory} = fixture()
  const first = await directory.list(['a','b','closed'],1,true)
  assert.deepEqual(first.unavailable,['closed'])
  assert.equal(first.rows.length,4)
  assert.ok(first.partial)
  const page = await directory.list(['a','b'],2,true)
  assert.equal(page.rows.length,8)
  assert.ok(!page.partial)
  assert.throws(()=>directory.take({ticket:first.rows[0].ticket,action:'open'},true))
  for (const action of ['open','rename','pin','unpin','archive','delete'] as const) {
    const {rows} = await directory.list(['a','b'],1,true)
    const {ticket} = rows.find(r=>r.gateway==='b' && r.bot.profile==='other')!
    const {target,edit} = directory.take({ticket,action},true)
    assert.deepEqual(target,{id:'b',profile:'other',sid:'same'})
    if (action!=='open') {
      assert.equal(edit?.row.title,'bother')
      assert.equal(edit?.action,action)
      assert.throws(()=>directory.take({ticket,action},true))
    }
  }
})

test('both windows must be writable and the offered owner must still be connected',async()=>{
  const {directory,grants,reconnect} = fixture()
  const ticket = async()=> (await directory.list(['b'],1,true)).rows[0].ticket
  const request = {action:'archive' as const,ticket:await ticket()}
  assert.throws(()=>directory.take(request,false))
  assert.equal(allowsRead('gatewaySessions',request),false)
  assert.ok(allowsRead('gatewaySessions',{action:'list'}))
  grants.set('b',false)
  assert.throws(()=>directory.take(request,true))
  assert.equal(directory.take({...request,action:'open'},false).target.id,'b')
  grants.set('b',true)
  reconnect()
  assert.throws(()=>directory.take(request,true))
  request.ticket = await ticket()
  grants.delete('b')
  assert.throws(()=>directory.take(request,true))
})
