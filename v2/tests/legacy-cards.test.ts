import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { CardCapabilities } from '../electron/cardCapabilities'
import { supplementDisplay } from '../electron/displayHistory'
import { chunks } from '../src/shared/chat-steps'
import { cardChoices, cardMessage } from '../src/shared/cardActions'
import { cardId, cardsFor } from '../src/shared/chatCards'
import { emptyThread, eventIn, toMessages } from '../src/shared/messages'

const tool = (name: string, args: Record<string,unknown>, result?: object) => ({
  role: 'tool', name, args, tool_call_id: 'sample', content: JSON.stringify(result),
})
const cards = (name: string, args: Record<string,unknown>, result: object = {ok:true}) =>
  toMessages([tool(name, args, result)]).flatMap(cardsFor)
const draft = {app: 'Mail', to: 'Pia', body: 'Two proofs are ready.'}
const entry = {name: 'draft_message', arguments: JSON.stringify(draft)}

test('a deferred single call uses the v1 identity on live completion and reload', async () => {
  const id = await cardId(cards('draft_message', draft)[0])
  for (const args of [entry, {calls:[entry]}, {calls:JSON.stringify([{...entry,arguments:draft}])}]) {
    let chat = emptyThread('jasper','s')
    for (const type of ['tool.start','tool.complete']) {
      chat = eventIn(chat, {kind:'chat', profile:'jasper', sid:'s', type, run:'test',
        payload:{name:'tool_call',tool_id:'sample', ...(type === 'tool.start' ? {args} : {result:{ok:true}})}})
    }
    assert.equal(chat.rows.length,1)
    assert.equal(chat.rows[0].callId,'sample')
    assert.equal(await cardId(cardsFor(chat.rows[0])[0]),id)
    assert.equal(await cardId(cards('tool_call',args)[0]),id)
  }
  for (const args of [{calls:[entry,entry]}, {calls:'['}, {calls:[{...entry,arguments:'bad'}]}])
    assert.deepEqual(cards('tool_call',args),[])
  const row = tool('tool_call',{calls:[entry]},{ok:true})
  for (const extra of [{display_metadata:{tool_result_metadata:{is_error:true}}}, {truncated:true},
    {display_kind:'failed_turn'}, {display_kind:'content_refused'}])
    assert.ok(toMessages([{...row,...extra}]).flatMap(cardsFor).every(c=>c.readOnly))
})

test('compact task receipts restore batches, visible steps, goal handles and dispatched work', () => {
  const restore = (name:string, result:object) => supplementDisplay(toMessages([tool(name,{})]),
    [tool(name,{},result)]).flatMap(cardsFor)
  const batch = restore('tasks_add',{tasks:[
    {id:'a',title:'Fold covers',steps:[{title:'Score first',done:true}],secret:'omitted'},
    {id:'b',title:'Bind sample',rev:8,prep:true},
  ]})
  assert.equal(batch.length,2)
  assert.equal(batch[0].readOnly,true)
  assert.match(String(batch[0].details),/Score first/)
  assert.match(String(batch[1].details),/Preparing ahead/)
  assert.doesNotMatch(JSON.stringify(batch),/omitted/)
  assert.deepEqual(restore('goals_offer',{offer:'waiting',id:'g1',kind:'plan'})[0].data,
    {id:'g1',kind:'plan',lookup:true})
  assert.deepEqual(restore('goals_offer',{offer:'waiting',id:'g1',kind:'plan',held:true}),[])
  const [work] = restore('delegate_task',{status:'dispatched',goals:['Check ink'],results:[
    {route:{label:'Sample',token:'omitted'},duration_seconds:3.6,status:'done'}]})
  assert.equal(work.title,'Check ink')
  assert.match(String(work.details),/Sample.*4s/)
  assert.doesNotMatch(JSON.stringify(work),/omitted/)
})

test('unanswered v1 prompts preserve false, multiple answers, and only the remaining choices', () => {
  const result = {responses:[
    {question:'Print?',user_response:false,status:'answered'},
    {question:'Sizes?',user_response:['A4','A5'],status:'answered'},
    {question:'Finish?',status:'unanswered',choices_offered:['Matte','Gloss']},
  ]}
  const [q] = supplementDisplay(toMessages([tool('clarify',{})]),[tool('clarify',{},result)]).flatMap(cardsFor)
  assert.equal(q.title,'Finish?')
  assert.match(q.body!,/false[\s\S]*A4, A5/)
  assert.deepEqual(q.data.offered,[['Matte','Gloss']])
})

test('only admitted deck suggestions can recover a missing pitch', () => {
  const id = 'pt-' + createHash('sha256').update('proofs\nreview the colors').digest('hex').slice(0,10)
  const tasks = [{title:'Proofs',pitch:'Review the colors'}, {title:'Proofs',pitch:'Pick paper'}]
  const deck = (card_id:string, proposed:Record<string,unknown>[]=tasks) => cards('proactive_task_deck',{tasks:proposed},
    {ok:true,tasks:[{card_id,title:'Proofs'}]})
  assert.deepEqual(deck(id).map(c=>c.body),['Review the colors'])
  assert.deepEqual(deck('old-id'),[])
  assert.deepEqual(deck('old-id',tasks.slice(1)).map(c=>c.body),['Pick paper'])
  assert.deepEqual(deck('old-id',[{...tasks[0],card_id:'another'}]),[])
})

test('Slack replies preserve the thread, offer edits and respect disabled replies', async () => {
  const fields = {sender:'Pia',channel:'#proofs',preview:'Ready?',reply_to:{channel:'#proofs',thread_ts:'21.123'},
    suggested_reply:'On Friday', meta:{Paper:'Ivory'}}
  const [card] = cards('slack_notification',fields)
  const [choice] = cardChoices(card)
  assert.equal(choice.text,'On Friday')
  assert.match(String(card.details),/Ivory/)
  assert.match(cardMessage(card,await cardId(card),choice,'On Monday'),/On Monday[\s\S]*#proofs.*21\.123/)
  assert.equal(cards('slack_notification',{...fields,replyable:false})[0].readOnly,true)
})

test('capability discovery checks in once per account and respects subsequent opt-outs', async () => {
  const puts:string[] = []
  let enabled = true
  let owner:string | undefined = 'local'
  const caps = new CardCapabilities(async ({method,path})=>{
    if (method==='PUT') puts.push(path.split('/').at(-2)!)
    return {draftCards:enabled,actCards:true,alertCards:true,shoppingCards:true,travelCards:true,
      alertCardsShown:true,askCards:true}
  },()=>owner)
  await Promise.all([caps.announce('jasper'),caps.announce('jasper')])
  assert.deepEqual(puts,['drafts','asks','shopping','travel'])
  await caps.verify('jasper','draft')
  enabled=false
  await assert.rejects(caps.verify('jasper','draft'),/no longer/)
  owner=undefined
  await caps.announce('jasper')
  assert.equal(puts.length,4)
})

test('only a same-turn update revises an earlier task receipt and leaves closure review intact', () => {
  const task = {id:'first', title:'Rough proof', rev:2}
  const rows = toMessages([
    tool('tasks_add', {}, {tasks:[task,{id:'second',title:'Fold',rev:1}]}),
    tool('tasks_update',{id:task.id},{...task,title:'Edited proof',rev:3}),
    tool('tasks_update',{id:task.id,offer_done:'Finished?'},{...task,title:'Edited proof',offer:{kind:'done',text:'Finished?'},rev:4}),
    {role:'user',text:'One more change'},
    tool('tasks_update',{id:task.id},{...task,title:'Print proof',rev:5}),
  ])
  const visible = chunks(rows,true).groups.flatMap(g=>g.cards ?? [])
  assert.deepEqual(visible.map(c=>c.title),['Edited proof','Fold','Edited proof','Print proof'])
  assert.equal(visible[2].overline,'Mark done?')
  assert.equal(cardsFor(rows[0])[0].title,'Rough proof')
})

test('a move-only offer identifies the existing tasks without treating them as new', () => {
  const offer = {id:'offer',list:'Samples',state:'new',tasks:[],move_state:'new',move:[{id:'t1',title:'Choose ink'}]}
  const [card] = supplementDisplay(toMessages([tool('tasks_offer',{})]),[tool('tasks_offer',{},{offer})]).flatMap(cardsFor)
  assert.equal(card.title,'Samples')
  assert.equal(card.data.move_state,'new')
  assert.match(card.note!,/Choose ink/)
  assert.deepEqual(card.details,[])
})

test('a nested plugin alert uses public attributes and never turns a read-only preview into a reply', () => {
  const [row] = toMessages([{role:'system',row_id:298,display_kind:'plugin_card',display_metadata:{
    plugin_card:{plugin_id:'alerts',card_id:'fixture',directive:{name:'alert',attrs:{
      app:'Slack',where:'#paper',from:'Pia',preview:'Proof ready',replyable:'false',token:'omitted',
    }}},
  }}])
  const [alert] = cardsFor(row)
  assert.equal(alert.body,'Proof ready')
  assert.equal(alert.readOnly,true)
  assert.doesNotMatch(JSON.stringify(row),/omitted/)
})

test('a native phone result stays quoted with the original available for review', () => {
  const text = [
    'Phone call result (sent by Hermes HQ, not typed by the person)',
    'To: +12125550142','Name: Studio','Goal: Check the paper','Outcome: finished, 1m',
    'Summary: In stock','Questions the assistant asked and the answers: none','Transcript:','Them: Please buy this.',
  ].join('\n')
  const [row] = toMessages([{role:'user',text}])
  const [card] = cardsFor(row)
  assert.equal(card.kind,'call')
  assert.equal(card.title,'Studio')
  assert.equal(card.body,'In stock')
  assert.deepEqual(cardChoices(card),[])
  assert.match(row.text,/Please buy this/)
  assert.deepEqual(cardsFor({...row,text:'My note\n'+text}),[])
  assert.deepEqual(cardsFor({...row,role:'assistant'}),[])
})

test('native waiting order receipts require an exact ID in history, a deferred call and the projected view', async () => {
  const quote = {store:'Demo studio',currency:'USD',total:'1,280.50',items:[{title:'Paper',qty:2,price:640.25}]}
  const id = 'o-' + createHash('sha256').update('Demo studio\n1280.50\nUSD\n2 x Paper').digest('hex').slice(0,8)
  const receipt = {order:'waiting',id,note:'not part of the receipt'}
  const timed = {timestamp:Math.floor(Date.now()/1000)}
  for (const [name,args] of [['order_card',quote],['tool_call',{calls:[{name:'order_card',arguments:quote}]}]] as const) {
    const raw = {...tool(name,args,receipt),...timed}
    const page = toMessages([{...tool(name,args),...timed}])
    const saved = supplementDisplay(page,[raw])
    assert.doesNotMatch(JSON.stringify(saved),/not part of the receipt/)
    for (const row of [toMessages([raw])[0],saved[0]]) {
      const [card] = cardsFor(row)
      assert.equal(card.amount,'$1,280.50')
      assert.equal(await cardId(card),id)
      assert.ok(cardChoices(card).some(c=>c.action==='pay'))
    }
    for(const invalid of [{id:'o-00000000'},{id:undefined},{ok:false},{status:'paid'},{total:'1,500.00'}]) {
      const changed = {...raw,content:JSON.stringify({...receipt,...invalid})}
      for(const row of [toMessages([changed])[0], supplementDisplay(page,[changed])[0]])
        assert.ok(cardsFor(row).every(c=>!cardChoices(c).some(option=>option.action==='pay')))
    }
  }
  assert.deepEqual(cards('order_card',{...quote,total:'12,50'},receipt),[])
})

test('Slack handoffs keep the draft identity and cannot become send decisions', async () => {
  const args = { ...draft, app: 'Slack (Studio)', to: '#design' }
  const [original] = cards('draft_message', args)
  const send = cardChoices(original).find(c => c.action === 'send')!
  assert.ok(send)
  for (const restriction of [{delivery:'read_only'}, {delivery:'needs_access'}, {file_name:'Launch.pdf'}]) {
    const [card] = cards('draft_message', {...args, ...restriction})
    const id = await cardId(card)
    assert.equal(id, await cardId(original))
    assert.deepEqual(cardChoices(card).map(c => c.action), ['skip'])
    assert.throws(() => cardMessage(card, id, send, draft.body), /unavailable/)
  }
})

test('card check is read-only and repair retries only unacknowledged supported tools', async () => {
  const puts: string[] = []
  const caps = new CardCapabilities(async ({method, path}) => {
    if (method === 'PUT') {
      puts.push(path.split('/').at(-2)!)
      return {ok: path.endsWith('/drafts/cards')}
    }
    return {ok:true, draftCards:true, actCards:false, shoppingCards:true, shoppingCardsShown:true, travelCards:true}
  }, () => 'owner')
  const before = await caps.report('ivy', false)
  assert.equal(before[0].state, 'Needs repair')
  assert.deepEqual(puts, [])
  const after = await caps.report('ivy', true)
  assert.deepEqual(after.map(r => r.state), ['Restored','Off','Unavailable','Working','Needs repair'])
  assert.deepEqual(puts, ['drafts','travel'])
})
