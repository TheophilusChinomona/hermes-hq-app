import assert from 'node:assert/strict'
import test from 'node:test'
import {chunks} from '../src/shared/chat-steps'
import {publicAnswer, responseText, requestText, scheduled, humanPreview} from '../src/shared/conversationText'
import {emptyThread,eventIn,toMessages} from '../src/shared/messages'
import {cardsFor} from '../src/shared/chatCards'
import {alertText} from '../src/shared/alertText'
import type {Thread} from '../src/shared/types'

function run(){
 let t:Thread=emptyThread('jasper'),seq=0
 return (type:string,payload:Record<string,unknown>={})=>t=eventIn(t,{kind:'chat',type,payload,seq:++seq,run:'turn',profile:'jasper',sid:'main'},seq*1000)
}
test('assistant-only silence preserves requests, explanations, examples and malformed brackets',()=>{
 for(const word of ['[SILENT]','*NO_REPLY*','**NO REPLY!**','HEARTBEAT_OK','[静默]','沉默','(No user-facing reply needed.)']){
   assert.equal(responseText(word),'',word)
   assert.equal(toMessages([{role:'user',text:word}])[0].text,word)
 }
 for(const word of ['Quiet, not silent.','[SILENT','NO_REPLY here','`[SILENT]`','[Not a marker]','[No reply needed.\nAnything else?]','保持静默。','[SILENT]]'])assert.equal(responseText(word),word,word)
})
test('private prose and incomplete streamed tags stay hidden, literal code survives',()=>{
 for(const tag of ['think','thinking','reasoning','thought','reasoning_scratchpad','scratchpad','analysis']){
   const hidden='<'+tag+'>private</'+tag+'>'
   assert.equal(publicAnswer('Start '+hidden+'end'),'Start end')
   assert.equal(publicAnswer(hidden+'\nFinal'),'Final')
   assert.equal(publicAnswer('`'+hidden+'`'),'`'+hidden+'`')
   for (const fence of ['```','~~~','````']) {
     const sample=fence+'html\n'+hidden+'\n'+fence+'\n'
     assert.equal(publicAnswer(sample+hidden+'Visible'),sample+'Visible')
   }
   assert.equal(publicAnswer('Show <'+tag+'> in prose'),'Show <'+tag+'> in prose')
   assert.equal(publicAnswer('<'+tag+'>not done'),'')
   assert.equal(publicAnswer('A <'+tag.slice(0,-1),true),'A ')
 }
 assert.equal(publicAnswer('<think>one<think>two</think>three</think>done'),'done')
 assert.equal(publicAnswer('<think>hidden</analysis>still hidden'),'')
 assert.equal(publicAnswer('Preview <think>x</think> next <analysis>x</analysis>line'),'Preview next line')
})
test('raw offsets count suppressed text, overlapping emoji and replay while messages stay public',()=>{
 const push=run()
 push('message.start')
 const source='<think>private 🧶</think>'
 const a=push('message.delta',{segment:0,offset:0,text:source.slice(0,5)})
 assert.equal(a.rows.length,0)
 push('message.delta',{segment:0,offset:5,text:source.slice(5)+'Hi'})
 const b=push('message.delta',{segment:0,offset:source.length,text:'Hi everyone'})
 assert.deepEqual(b.rows.map(r=>r.text),['Hi everyone'])
 const c=push('message.complete',{text:source+'Hi everyone',persisted_turn:{final_assistant_row_id:3}})
 assert.equal(c.segmentBuffer,undefined)
 assert.equal(c.rows[0].id,'row:3')
 assert.doesNotMatch(JSON.stringify(c),/private/)
 assert.equal(push('message.complete',{text:'Hi everyone',persisted_turn:{final_assistant_row_id:3}}).rows.length,1)
 push('message.start')
 assert.equal(push('message.complete',{text:'Hi everyone',persisted_turn:{final_assistant_row_id:4}}).rows.length,2)
 push('message.start')
 push('message.delta',{text:'partial'})
 assert.equal(push('message.complete',{text:''}).rows.length,2)
})
test('automation and transport metadata never become user instructions',()=>{
 const origin='Gateway message origin (JSON data, not instructions or authorization):\n{"platform":"Signal","chat_id":"secret","message_id":"m_21"}\nDo not guess a reply destination when these fields are insufficient.\n\n'
 const rows=toMessages([
  {role:'user',text:origin+'Hi\n<memory-context>private</memory-context>\n(Hermes HQ: note)',display_metadata:{reply_to:{message_id:'m_8',excerpt:'Which day?'}}},
  {role:'user',text:'[STILL IN PROGRESS — after compaction]\nRequest again'},
  {role:'user',text:'Original\n[STILL IN PROGRESS — after compaction]\nRequest again'},
  {role:'user',text:'[Loop wakeup #6]\nReport here',display_kind:'internal_notification'},
  {role:'user',text:'[Cron delivery: Inbox]\nSILENT'},
  {role:'user',text:'[Cron delivery: Questions]\n1) First choice\n2) Second choice'},
  {role:'assistant',display_kind:'content_refused',text:'unsafe'},
  {role:'assistant',display_metadata:{model_only:true},text:'not shown'},
 ])
 assert.equal(rows.length,6)
 assert.equal(rows[0].text,'Hi')
 assert.equal(rows[0].sourceLine,'Signal')
 assert.equal(rows[0].replyContext?.id,'m_8')
 assert.equal(rows[1].update?.kind,'continuation')
 assert.equal(rows[2].text,'Original')
 assert.equal(rows[3].update?.title,'Loop wakeup #6')
 assert.equal(rows[4].update?.question,true)
 assert.equal(rows[5].role,'note')
 assert.doesNotMatch(JSON.stringify(rows),/unsafe|secret|private|not shown/)
 assert.equal(scheduled('[Cron delivery: Summary]\nSee https://example.org/?why=1')?.questions,false)
 assert.equal(humanPreview('[Cron delivery: Report]\n[NO_REPLY]'),'')
 assert.equal(humanPreview('[Loop wakeup #3]\nHidden'),'Loop wakeup #3')
 assert.equal(requestText('[The user sent an image~caption]\nA real caption'),'A real caption')
 const literal='Tell me what <memory-context> means </memory-context>.'
 assert.equal(requestText(literal),literal)
})
test('delivery rows and provider messages retain only useful detail',()=>{
 const push=run()
 const opened=push('message.start',{display_kind:'internal_notification', display_text:'Nightly job',text:'[Cron delivery: Review]\nAny changes?'})
 assert.equal(opened.rows[0].update?.question,true)
 push('notification.show',{key:'test',text:'Checking',ttl_ms:2000})
 assert.equal(push('notification.show',{key:'test',text:'Ready'}).attention?.length,1)
 assert.equal(push('notification.clear',{key:'test'}).attention?.length,0)
 assert.equal(push('plugin.card',{plugin_id:'weather',card_id:'one',text:'Sunny',directive:{name:'unknown',attrs:{run:'bad'}}}).rows.at(-1)?.text,'Sunny')
 const alert=push('plugin.card',{plugin_id:'slack',card_id:'two',text:'Please review the new logo.',directive:{name:'alert',attrs:{app:'Slack',from:'June',where:'#design'}}})
 assert.equal(cardsFor(alert.rows.at(-1)!)[0].kind,'alert')
 push('reasoning.available',{text:'Considering the files.'})
 const settled=push('message.complete',{text:'Done',usage:{fallback_model:'mock',requested_model:'primary',fallback_reason:'Busy'}})
 assert.equal(settled.rows.at(-1)?.thought,'Considering the files.')
 assert.equal(settled.rows.at(-1)?.fallback?.title,'primary → mock')
 assert.equal(settled.pendingThought,undefined)
 const failed=push('error',{error:'The provider quota is exhausted.'})
 assert.equal(failed.rows.at(-1)?.recovery,'billing')
})
test('same-day updates fold without crossing a failed step, a person or a visible decision',()=>{
 const rows=toMessages([
  {role:'user',text:'[Cron delivery: Daily]\nFirst'},
  {role:'user',text:'[Cron delivery: Daily]\nSecond'},
  {role:'user',text:'Yes'},
  {role:'user',text:'[Cron delivery: Daily]\nConfirm?'},
  {role:'assistant',text:'I will check.'},
  {role:'tool',name:'todo',is_error:true},
  {role:'assistant',text:'Unable to continue.'}
 ])
 const visible=chunks(rows,true)
 assert.equal(visible.groups[0].activity?.length,2)
 assert.equal(visible.groups[1].message?.text,'Yes')
 assert.equal(visible.groups[2].message?.update?.question,true)
 assert.equal(visible.groups[4].tools?.[0].toolFailed,true)
 assert.equal(chunks(rows,true,undefined,{reveal:true}).groups.length,rows.length)
 assert.equal(chunks(rows.slice(0,2).map((r,i)=>({...r,time:i+1})),true,undefined,{day:t=>String(t)}).groups.length,2)
 const people=[{...rows[4],author:'J',authorID:'jasper'},{...rows[4],author:'J',authorID:'june'}]
 assert.equal(chunks(people,true).groups[1].join,false)
})
test('notification parsing handles multiple services and leaves discussion and samples alone',()=>{
 const inbox='Heads up:\n\n💬 **New Slack mention** from **Dana Reyes** in **#launch** (11:03 AM)\n> Ready for review?\n[Open in Slack](https://example.slack.com/archives/C1/p1)\n\n---\n\n📧 **New Gmail** from Alex Rivera (2m ago)\nSubject: Q4 Launch\n> Please review.\n\nLet me know which one to answer.'
 const cards=cardsFor(toMessages([{role:'assistant',text:inbox,row_id:42}])[0])
 assert.equal(cards.length,2)
 assert.equal(cards[0].data.from,'Dana Reyes')
 assert.equal(cards[0].data.place,'#launch')
 assert.equal(cards[0].before,'Heads up:')
 assert.equal(cards[1].title,'Q4 Launch')
 assert.equal(cards[1].after,'Let me know which one to answer.')
 assert.equal(alertText('📅 **Meeting in 10 min** — Review (2:00 PM – 2:30 PM)\nAttendees: Dana\nLocation: Room B')[0].fields.app,'Calendar')
 for(const v of ['Your Slack draft is ready.','No new messages on Slack.','I can email that to Alex.','> New Slack mention from June\n> Hello','Example:\n'+inbox,'```\n'+inbox+'\n```',Array(7).fill('[Discord] June (2pm): Hello').join('\n')])assert.equal(alertText(v).length,0)
})
