import test from 'node:test'
import assert from 'node:assert/strict'
import {acknowledged,delivered} from '../electron/delivery'
import {sendDigest} from '../electron/recovery'
import type {PromptReceiptResult,StoredTranscriptRow} from '../vendor/hermes/gateway-contract.generated'

const entry={id:'a',profile:'f',sid:'s',text:'Yes',time:1717500000000,after:72,files:[]}
const echo:StoredTranscriptRow={row_id:73,role:'user',text:'Yes',timestamp:entry.time/1000,row_kind:'message'}
test('delivery compares the original cursor, clock, role and private display flags before accepting an echo',()=>{
  assert.deepEqual([...delivered([entry],[echo])],['a'])
  for(const diff of [{row_id:72},{timestamp:0},{timestamp:entry.time-60001},{role:'assistant'},{display_kind:'hidden'},{display_metadata:{model_only:true}},{truncated:true},{input_id:'foreign'},{text:'Yes indeed'}]){
    assert.equal(delivered([entry],[{...echo,...diff}]).size,0)
  }
  assert.equal(delivered([entry,{...entry,id:'b'}],[echo]).size,0)
  assert.deepEqual([...delivered([entry,{...entry,id:'b'}],[{...echo,input_id:'b'}])],['b'])
  assert.equal(delivered([{...entry,after:undefined}],[{...echo,timestamp:entry.time-1}]).size,0)
  assert.equal(delivered([{...entry,submitted:sendDigest('Yes\n@file:one')}],[echo]).size,0)
  assert.deepEqual([...delivered([{...entry,files:['one'],submitted:sendDigest('Yes\n@file:one')}],[{...echo,text:'Yes\r\n@file:one',input_id:'a'}])],['a'])
})
test('a gateway five minutes behind can confirm a newer message but not a copied old one', () => {
  const afterAt = entry.time - 301_000
  const send = { ...entry, afterAt }
  const recent = { ...echo, timestamp: (afterAt + 1000) / 1000 }
  assert.deepEqual([...delivered([send], [recent])], [entry.id])
  assert.equal(delivered([send], [{ ...recent, timestamp: afterAt / 1000 }]).size, 0)
  assert.equal(delivered([send], [{ ...recent, row_id: entry.after }]).size, 0)
  assert.equal(delivered([entry], [recent]).size, 0)
})
test('delivery rejects a stale, replaced, cancelled or unrelated acknowledgement',()=>{
  const send={...entry,admission:'token'}
  const ack={admission_id:'token',ref:{session_id:'s',profile_id:'f'},sequence:12,authority_epoch:1,execution_generation:3,status:'terminal',outcome:'completed'} as PromptReceiptResult
  assert.ok(acknowledged(send,ack))
  const interrupted={...ack,outcome:'interrupted'}
  assert.ok(acknowledged(send,interrupted))
  assert.ok(acknowledged(send,{...interrupted,steer_evidence:'consumed'}))
  assert.ok(!acknowledged(send,{...interrupted,steer_evidence:'needs_confirmation'}))
  assert.ok(!acknowledged(send,{...interrupted,steer_evidence:'unknown'}))
  for(const outcome of ['replaced','rejected','cancelled','expired'])assert.ok(!acknowledged(send,{...ack,outcome}))
  assert.ok(!acknowledged(send,{...ack,status:'unknown'}))
  assert.ok(!acknowledged(send,{...ack,admission_id:'other'}))
  assert.ok(!acknowledged({...send,sid:'different'},ack))
})

test('a foreign or contradictory admission never settles an identical reply by text', () => {
  const send = { ...entry, admission: 'ours' }
  assert.equal(delivered([entry], [{ ...echo, admission_id: 'foreign' }]).size, 0)
  assert.equal(delivered([send], [{ ...echo, admission_id: 'foreign', input_id: entry.id }]).size, 0)
  assert.equal(delivered([send], [{ ...echo, admission_id: 'ours', input_id: 'other' }]).size, 0)
  assert.deepEqual([...delivered([send], [{ ...echo, admission_id: 'ours' }])], [entry.id])
  assert.deepEqual([...delivered([entry], [{ ...echo, admission_id: 'new', input_id: entry.id }])], [entry.id])
})


test('a matching digest without delivery IDs stays uncertain on current submissions', () => {
  const doubtful = new Set<string>()
  const current = {...entry, submitted: sendDigest('Yes')}
  assert.equal(delivered([current], [echo], doubtful).size, 0)
  assert.deepEqual([...doubtful], ['a'])
  assert.deepEqual([...delivered([current], [{...echo, input_id:'a'}])], ['a'])
})

test('stored history confirms a send by its submission ID wherever the gateway puts it', () => {
  const current = {...entry, submitted: sendDigest('Yes')}
  for (const ids of [
    {submission_id: 'a'},
    {display_metadata: {submission_id: 'a'}},
    {display_metadata: {input_id: 'a'}},
    {admission_id: 'new', display_metadata: {submission_id: 'a'}},
    // Two sends joined into one turn are both stored.
    {display_metadata: {submission_id: 'other', submission_ids: ['other', 'a']}},
  ]) assert.deepEqual([...delivered([current], [{...echo, ...ids}])], ['a'], JSON.stringify(ids))
  // Another device's identical words neither confirm this send nor cast doubt on it.
  const doubtful = new Set<string>()
  assert.equal(delivered([current], [{...echo, display_metadata: {submission_id: 'other'}}], doubtful).size, 0)
  assert.equal(doubtful.size, 0)
  assert.equal(delivered([{...current, admission: 'ours'}],
    [{...echo, admission_id: 'foreign', display_metadata: {submission_id: 'a'}}]).size, 0)
})
