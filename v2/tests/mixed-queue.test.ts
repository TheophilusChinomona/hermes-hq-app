import assert from 'node:assert/strict'
import test from 'node:test'
import type { Thread } from '../src/shared/types'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'
import { mixedQueue } from '../src/shared/mixedQueue'
import { visibleRow } from '../src/shared/timeline'
import { desktopGuide } from '../src/shared/userText'
import { publicRows } from '../src/shared/continuity'
import { lastShownMessage } from '../src/shared/chatPreview'
import { messageWords } from '../src/shared/voiceMemo'
import { searchMessages } from '../electron/sessionSearch'
import { supplementDisplay } from '../electron/displayHistory'
import { mixedQueuePreviews } from '../electron/mixedQueuePreview'
import { footer, frame, helper, mixed, mixedRow, notice } from './support/mixed-queue'

const words = 'Check the sample.\n\nUse blue.'
test('a merged queue turn keeps human words and separates the background result', () => {
  const rows = toMessages([mixedRow])
  assert.deepEqual(rows.map(row => [row.role,row.text]), [
    ['user',words],
    ['note','Background process proc_sample completed normally (exit code 0).\nCommand: printf sample\nOutput:\n{"sample":true}'],
  ])
  assert.equal(rows[1].update?.kind,'process')
  assert.equal(rows[0].id,'row:42')
  assert.equal(rows[1].id,'row:42:mixed:0')
  assert.equal(visibleRow(mixedRow,mixed)?.text, words)
})

for (const count of [1,2,5]) for (const n of [1,2,4]) for (const auto of ['', '[Hermes HQ Auto]\n\n', desktopGuide+'\n\n']) for (const suffix of ['', '\n\n[Sent from HQ on iPhone]']) {
  test(`${count} asks / ${n} notices / Auto=${auto.length} / suffix=${!!suffix}`, () => {
    const asks = Array.from({length:count}, (_,i) => `Sample ${i+1} 🎨\nKeep this line.`)
    const notes = Array.from({length:n}, (_,i) => i%2 ? helper : notice)
    const text = frame(asks.map((ask,i) => (i ? '' : auto)+ask+suffix), notes)
    const rows = toMessages([{...mixedRow,content:text,display_metadata:{typed_ask:asks[0]}}])
    assert.equal(rows[0].text, asks.join('\n\n'))
    assert.equal(rows.length, 1+n)
    assert.deepEqual(rows.slice(1).map(row => row.update?.kind), notes.map((_,i) => i%2 ? 'helper' : 'process'))
    assert.equal(new Set(rows.map(row=>row.id)).size,rows.length)
    assert.deepEqual(toMessages([{...mixedRow,content:text,display_metadata:{typed_ask:asks[0]}}]),rows)
  })
}

test('exact receipt can establish the first Auto input, but submission/owner shapes alone cannot', () => {
  const id = 'hq-local-user-71-42'
  const display_metadata = {submission_id:id,gateway_input_owner:'00000000-0000-5000-8000-000000000001'}
  const row = {...mixedRow,display_metadata}
  assert.equal(toMessages([row])[0].text,mixed)
  const context = {submitted:(key:string,text:string) => key===id && text==='[Hermes HQ Auto]\n\nCheck the sample.'}
  assert.equal(toMessages([row],undefined,undefined,context)[0].text,words)
  assert.equal(toMessages([{...row,display_metadata:{...display_metadata,submission_id:'other'}}],undefined,undefined,context)[0].text,mixed)
})

test('literal whole frames and nested markers stay exactly as typed', () => {
  for (const literal of [mixed, '[User message]\nExample', '[Hermes HQ Auto]\n\nExample', notice]) {
    assert.equal(toMessages([{...mixedRow,content:literal,display_metadata:{typed_ask:literal}}])[0].text,literal)
  }
  const literal = '[Hermes HQ Auto]\n\nExplain this tag.'
  const text = frame(['[Hermes HQ Auto]\n\n'+literal,'A literal [User message] example.'])
  assert.equal(toMessages([{...mixedRow,content:text,display_metadata:{typed_ask:literal}}])[0].text,literal+'\n\nA literal [User message] example.')
  // No later-part provenance: a tag typed into a later message is not stripped.
  const later = frame(['First.',literal])
  assert.equal(toMessages([{...mixedRow,content:later,display_metadata:{typed_ask:'First.'}}])[0].text,'First.\n\n'+literal)
})

test('missing, mismatching and partial envelopes are never partially stripped', () => {
  for (const content of [mixed.slice(0,-1),mixed+' trailing',mixed.replace(footer,''),mixed.replace('Output:','Result:'),
    mixed.replace('[User message]\nUse blue.','[User message]\n'), 'Quoted:\n'+mixed,
    mixed.replace('Use blue.','Use blue.\n[User message]\nLiteral nested header')]) {
    assert.equal(toMessages([{...mixedRow,content}])[0].text,content.trim())
    assert.equal(mixedQueue({...mixedRow,content},content),undefined)
  }
  for (const display_metadata of [{},{typed_ask:'Other words'},{typed_ask:''},{typed_ask:mixed}]) {
    assert.equal(toMessages([{...mixedRow,display_metadata}])[0].text,mixed)
  }
})

test('top-level and attachment display projections win, including intentional empty text', () => {
  for (const display_content of ['',words,mixed]) {
    const rows = toMessages([{...mixedRow,display_content}])
    assert.equal(rows.length,display_content ? 1 : 0)
    if (display_content) assert.equal(rows[0].text,display_content)
  }
  const rows = toMessages([{...mixedRow,content:[{type:'text',text:'private',display_content:mixed}]}])
  assert.equal(rows.length,1)
  assert.equal(rows[0].text,mixed)
  assert.deepEqual(toMessages([{...mixedRow,display_kind:'hidden'}]),[])
})

test('multimodal history keeps references with the person and never attaches them to a notice', () => {
  const content = frame(['Check the sample.','Use blue.\n@image:/fixture/sample.png'])
  const rows = toMessages([{...mixedRow,content:[{type:'text',text:content},{type:'input_image',image_url:'data:image/png;base64,abcd'}]}])
  assert.equal(rows[0].text,words)
  assert.equal(rows[0].files?.[0].path,'/fixture/sample.png')
  assert.equal(rows[1].files,undefined)
  assert.equal(messageWords(rows[0]),words)
  assert.equal(lastShownMessage(rows,true)?.text,words)
  assert.equal(publicRows(rows)[0].text,words)
})

test('the first stamped ask may carry image references after its caption', () => {
  const content = frame(['[Hermes HQ Auto]\n\nCheck the sample.\n@image:/fixture/sample.png','Use blue.'])
  const rows = toMessages([{...mixedRow,content}])
  assert.equal(rows[0].text,words)
  assert.equal(rows[0].files?.[0].path,'/fixture/sample.png')
  assert.equal(rows[1].update?.kind,'process')
})

test('live mixed start uses the same rows as restored history', () => {
  let chat: Thread = {...emptyThread('sample'),sid:'sample-main'}
  chat = eventIn(chat,{kind:'chat',profile:'sample',sid:'sample-main',type:'message.start',run:'sample-run',
    payload:{...mixedRow,text:mixed},seq:1})
  assert.deepEqual(chat.rows.map(row=>[row.role,row.text,row.update]),toMessages([mixedRow]).map(row=>[row.role,row.text,row.update]))
  assert.equal(chat.running,true)
})

test('message search verifies human words and rejects marker/result-only matches', async () => {
  const list = async () => ({scope:'stored' as const,sessions:[{id:'sample-main',session_id:'sample-main',title:'Samples',source:'gui',started_at:1,message_count:1,running:false}]})
  const service = async (call:{path:string}) => call.path.endsWith('/messages')
    ? {session_id:'sample-main',messages:[mixedRow]} : {results:[{session_id:'sample-main'}]}
  for (const query of ['User message','proc_sample','sample":true','Internal notification'])
    assert.deepEqual((await searchMessages(service,list,{profile:'sample',query})).matches,[])
  const result = await searchMessages(service,list,{profile:'sample',query:'Use blue'})
  assert.equal(result.matches.length,1)
  assert.equal(result.matches[0].excerpt,'Check the sample. Use blue.')
})

test('a mixed delivery uses the ordinary teammate result classifier', () => {
  const delivery = notice.replace('printf sample','python3 /fixture/dm_delivery.py --run-delivery --target studio')
    .replace('{"sample":true}','{"reply":"The sample is ready.","status":"settled"}')
  const row = {...mixedRow,content:frame(['Check the sample.'],[delivery])}
  const rows = toMessages([row])
  assert.equal(rows[0].text,'Check the sample.')
  assert.equal(rows[1].role,'assistant')
  assert.equal(rows[1].author,'studio')
  assert.equal(rows[1].text,'The sample is ready.')
  const switched = {role:'user',row_id:43,display_kind:'model_switch',display_metadata:{model:'sample-new'},content:''}
  const answer = {role:'assistant' as const,row_id:44,content:'Ready.'}
  assert.ok(supplementDisplay([...rows,...toMessages([answer])],[row,switched,answer],{first:'row:42'}).some(row=>row.id==='row:43'))
})

test('synthetic mixed notices do not invalidate the physical history range', () => {
  const switched = {role:'user',row_id:43,display_kind:'model_switch',display_metadata:{model:'sample-new'},content:''}
  const answer = {role:'assistant' as const,row_id:44,content:'Ready.'}
  const shown = toMessages([mixedRow,answer])
  const supplemented = supplementDisplay(shown,[mixedRow,switched,answer],{first:'row:42'})
  assert.ok(supplemented.some(row=>row.id==='row:43'))
  assert.equal(supplemented.find(row=>row.id==='row:42:mixed:0')?.update?.kind,'process')
  const orphan = shown.slice(1)
  assert.deepEqual(supplementDisplay(orphan,[mixedRow,switched,answer],{first:'row:42'}),orphan)
  const wrongParent = shown.map(row=>row.update ? {...row,id:'row:43:mixed:0'} : row)
  assert.deepEqual(supplementDisplay(wrongParent,[mixedRow,switched,answer],{first:'row:42'}),wrongParent)
})

test('list previews verify truncated snippets without changing literal or unrelated rows', async () => {
  const session = (id:string,preview:string) => ({id,session_id:id,title:'Samples',source:'gui',started_at:1,message_count:1,running:false,preview})
  const list = {scope:'stored' as const,sessions:[session('mixed',mixed.slice(0,100)),session('literal',mixed.slice(0,100)),session('plain','Ordinary words')]}
  const reads:string[] = []
  const result = await mixedQueuePreviews(list,async sid => { reads.push(sid); return sid==='mixed' ? [mixedRow] : [{...mixedRow,display_metadata:{typed_ask:mixed}}] })
  assert.deepEqual(result.sessions.map(row=>row.preview),[words,mixed.slice(0,100),'Ordinary words'])
  assert.deepEqual(reads.sort(),['literal','mixed'])
  assert.equal(list.sessions[0].preview,mixed.slice(0,100))
  const failed = await mixedQueuePreviews(list,async () => {throw Error('offline')})
  assert.deepEqual(failed,list)
})
