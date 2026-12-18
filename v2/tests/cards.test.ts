import assert from 'node:assert/strict'
import test from 'node:test'
import {cardChoices, cardMessage, cardReceipt, decisionState} from '../src/shared/cardActions'
import {cardsFor, cardId, safeWeb} from '../src/shared/chatCards'
import {toMessages} from '../src/shared/messages'
import {chunks} from '../src/shared/chat-steps'
import {supplementDisplay} from '../electron/displayHistory'
import {decisionMark} from '../src/shared/conversationText'

const tool = (name:string, args:Record<string,unknown>, result:unknown={ok:true})=>toMessages([{role:'tool',name,args,tool_call_id:'call1',content:JSON.stringify(result)}])[0]
const draft = tool('draft_message',{app:'Slack',to:'#demo',body:'The fictional draft is here.'})
const question=tool('ask_to_act',{question:'Meet at two?', choices:['Yes','No'], app:'Mail',reply_to:{app:'Mail',to:'Ivy'},replies:['I will be there.','Maybe later.']})
test('HQ decisions are bound to the reviewed text and restore a readable receipt',async()=>{
 const card=cardsFor(draft)[0]
 const id=await cardId(card)
 assert.equal(id,'d-65609f1b')
 const [send,skip]=cardChoices(card)
 const result=cardMessage(card,id,send,'New copy')
 assert.equal(result,'[Hermes HQ draft d-65609f1b: send]\nI edited it. Send this to #demo (Slack) exactly as written:\n\nNew copy')
 assert.equal(cardReceipt(result),'Send it with my edits')
 const answer=toMessages([{role:'user',text:result}])[0]
 assert.equal(answer.text,'Send it with my edits')
 assert.deepEqual(answer.decision,{kind:'draft',id,choice:'send'})
 assert.equal(decisionState(card,id,[answer]),answer.text)
 assert.equal(decisionState(card,id,[{...answer,delivery:'unknown'}]),'Delivery unconfirmed')
 assert.equal(decisionState(card,id,[{...answer,delivery:'failed'}]),'')
 assert.equal(decisionState(card,id,[],[result]),'Queued')
 assert.equal(cardReceipt(cardMessage(card,id,skip,'')),'Don’t send it')
 assert.throws(()=>cardMessage(card,id,send,'\n'))
 assert.throws(()=>cardMessage(card,id,{...send,action:'pay'},'Send?'))
 assert.throws(()=>cardMessage({...card,data:{app:'Slack',to:'June\nsomewhere else'}}, id,send,'Hello'))
 assert.equal(decisionMark('[Hermes HQ draft d-foo: send]'),undefined)
})
test('prepared replies are distinct from free text and ordinary choices',async()=>{
 const card=cardsFor(question)[0]
 const id=await cardId(card)
 const [first,,other]=cardChoices(card)
 assert.equal(first.input,'Prepared reply')
 assert.match(cardMessage(card,id,first,'Yes, thanks.'),/I edited it\. Yes\. Send this to Ivy \(Mail\) exactly as written:\n\nYes, thanks\.$/)
 assert.equal(cardReceipt(cardMessage(card,id,first,first.text)),'Yes.')
 assert.equal(cardReceipt(cardMessage(card,id,other,'Only after 3.')),'Only after 3.')
 const human=toMessages([{role:'user',text:'Continue'}])[0]
 assert.equal(decisionState(card,id,[human]),'Earlier request')
 const note=cardsFor(draft)[0]
 assert.equal(decisionState(note,'d-65609f1b',[human]),'')
 assert.equal(decisionState(note,'d-65609f1b',[human,draft]),'Replaced')
 assert.equal(decisionState({...note,data:{...note.data,expires_at:10}},'d-65609f1b',[human,draft],[],10000),'Expired')
 assert.equal(decisionState(note,'d-65609f1b',[human,human]),'Earlier request')
 assert.equal(decisionState({...card,data:{expires_at:10}},id,[],[],10000),'Expired')
})
test('malformed, failed and pending results do not make actionable cards',()=>{
 for (const m of [{...draft,pending:true},{...draft,stopped:true},{...draft,toolFailed:true},{...draft,result:'{"ok":false}'},{...draft,args:'{bad'},tool('draft_message',{app:'Mail'})]) assert.equal(cardsFor(m).length,0)
 for(const url of ['javascript:alert(1)','file:///tmp/1','data:text/html,1','https://user:pass@invalid.test','/relative']) assert.ok(!safeWeb(url))
 assert.equal(cardsFor(tool('show_products',{products:[{title:'A',store:'Store',url:'javascript:evil'}]})).length,0)
 const user=toMessages([{role:'user',text:'Draft ready.'}])[0]
 const lead=toMessages([{role:'assistant',text:'Your draft is ready to review.'}])[0]
 assert.deepEqual(chunks([draft,lead,user],true).groups.map(g=>g.message?.text||'card'),['card','Draft ready.'])
 assert.equal(chunks([draft,lead],true,undefined,{showCards:false}).groups[1].message?.text,lead.text)
})
test('saved task results require an exact call, name and occurrence and omit all unrelated fields',()=>{
 const visible = toMessages([{role:'tool',name:'tasks_add',tool_call_id:'call1',timestamp:22}])
 const raw={role:'tool',tool_name:'tasks_add',timestamp:22,tool_call_id:'call1',content:JSON.stringify({id:'t1',title:'Samples',rev:3,hidden:'not displayed',offer:{kind:'done',secret:'not displayed'}})}
 const result=supplementDisplay(visible,[{role:'system',content:'private'},raw])
 assert.equal(cardsFor(result[0])[0].title,'Samples')
 assert.doesNotMatch(JSON.stringify(result),/not displayed|private/)
 for(const rows of [[raw,raw],[{...raw,timestamp:23}],[{...raw,tool_name:'tasks_update'}],[{...raw,tool_call_id:'other'}],[{...raw,display_kind:'hidden'}],[{...raw,display_metadata:{model_only:true}}]]) assert.equal(cardsFor(supplementDisplay(visible,rows)[0]).length,0)
 assert.equal(supplementDisplay(visible,[{...raw,is_error:true}])[0].toolFailed,true)
 const note={role:'user',row_id:2,display_kind:'model_switch',content:'[System: The active model for this chat has changed to mock-model via provider fixture. From this point internal]'}
 const answer={role:'assistant',row_id:3,text:'Visible'}
 const enriched=supplementDisplay(toMessages([answer]),[note,answer])
 assert.deepEqual(enriched.map(r=>r.text),['Model changed to mock-model · fixture','Visible'])
 assert.equal(supplementDisplay(enriched,[note,answer]).length,2)
})
test('changes and tools can be controlled independently',()=>{
 const change=tool('write_file',{path:'a.txt'},{diff:'@@\n+text'})
 const rows=[{...change,id:'other',name:'read_file'},change]
 const only=chunks(rows,true)
 assert.equal(only.groups[0].tools?.length,2)
 assert.equal(only.groups[1].cards?.[0].kind,'files')
 const result=chunks([...rows,...toMessages([{role:'assistant',text:'The updated plan covers all four sites.'}])],true)
 assert.equal(result.groups[0].tools?.length,2)
 assert.equal(result.groups.at(-1)?.cards?.[0].kind,'files')
 assert.equal(chunks(rows,false).groups.length,1)
 assert.equal(chunks(rows,false,undefined,{changes:'hidden'}).groups.length,0)
})

test('expired orders, replacements, overlapping totals and approval links are scoped to the occurrence', async()=>{
 const {paymentApproval}=await import('../src/shared/chatCards')
 for(const url of ['https://app.link.com.example.org/activity/approve/1','https://app.link.com:8080/activity/approve/1','https://app.link.com/activity/approve/..','https://app.link.com/activity/approve/a%2Fb','http://www.paypal.com/checkoutnow','https://www.paypal.com/other','https://user@app.link.com/activity/approve/abc','https://www.paypal.com/checkoutnow/../steal'])assert.equal(paymentApproval(url),undefined)
 for (const [url,service] of [['https://app.link.com/activity/approve/demo_1','Link'],['https://www.paypal.com/checkoutnow?token=fictional','PayPal']]) {
    const approval=paymentApproval(url)
    assert.equal(approval?.service,service)
    const args={store:'Fictional',items:[{qty:1,title:'Sample'}],total:57,currency:'USD',approve_url:url}
    const original={...tool('order_card',args),time:1700000000000}
    const card=cardsFor(original)[0]
    const id=await cardId(card)
    const later={...original,id:'other',callId:'other',time:original.time+4000}
    const [pay,cancel]=cardChoices(card)
    const wire=cardMessage(card,id,pay,'')
    assert.doesNotMatch(wire,/https:|Place this order now/)
    assert.equal(cardReceipt(wire),'Sent to '+service+' for approval')
    const answer=toMessages([{role:'user',text:cardMessage(card,id,cancel,'')}])[0]
    assert.equal(decisionState(card,id,[later,answer],[],original.time+5000),'Replaced')
    assert.equal(decisionState(card,id,[answer,later],[],original.time+5000),'Cancel the order')
    assert.equal(decisionState(cardsFor(later)[0],id,[],[],later.time+5000),'')
    assert.equal(decisionState(card,id,[],[],original.time+86400000),'Expired')
    assert.deepEqual(cardChoices(cardsFor(tool('order_card',{...args,approve_url:'https://example.org'}))[0]),[])
 }
})

test('a travel change refers only to the most recent selection in the same search',async()=>{
 const {bookings}=await import('../src/shared/cardActions')
 const listing=tool('show_hotels',{hotels:['Bay','Hill'].map((name,i)=>({name,url:'https://example.org/'+i,total:200}))})
 const options=cardsFor(listing)
 const ids=await Promise.all(options.map(cardId))
 const rows=toMessages(options.map((card,i)=>({role:'user',text:cardMessage(card,ids[i],cardChoices(card)[0],'')})))
 assert.deepEqual(bookings(options,ids,rows,[]),ids)
 assert.equal(decisionState(options[0],ids[0],rows),'')
 assert.ok(decisionState(options[1],ids[1],rows))
 const back=cardMessage(options[0],ids[0],cardChoices(options[0],options[1])[0],'',options[1])
 assert.match(back,/Hill I asked for before: drop that one/)
 assert.deepEqual(bookings(options,ids,rows,[back]),[...ids,ids[0]])
 assert.deepEqual(bookings(options,ids,[{...listing,id:'later'},...rows],[]),[])
 assert.equal(decisionState(options[1],ids[1],[{...listing,id:'later'},...rows]),'Replaced')
})
test('late clarification is a new contextual answer on a settled question only',async()=>{
 const call=tool('clarify',{questions:[{question:'One\nthing?'},{question:'What time?'}]},{status:'expired'})
 const [card]=cardsFor(call)
 const wire=cardMessage(card,await cardId(card),cardChoices(card)[0],JSON.stringify(['Yes','Noon']))
 assert.match(wire,/^\[Hermes HQ question q-[a-f0-9]{8}: answer\]\n/)
 assert.match(wire,/Q: One thing\?\nA: Yes\n\nQ: What time\?\nA: Noon/)
 assert.equal(cardReceipt(wire),'Yes\nNoon')
 assert.equal(cardChoices(cardsFor(tool('clarify',{question:'Ready?'},{answer:'Yes'}))[0]).length,0)
 assert.throws(()=>cardMessage(card,card.fixedId!,cardChoices(card)[0],'["Only one answer"]'))
})
test('complete structured results win over captions on live turns and reload, while clipped content stays inert',async()=>{
  const {emptyThread,eventIn}=await import('../src/shared/messages')
  const large={id:'receipt',task:{id:'long',rev:1,title:'Sort swatches',status:'open'},title:'Sort swatches',rev:1,detail:'x'.repeat(31000)}
  const payload={tool_call_id:'receipt',name:'tasks_add',result_text:'Added a task',result:large}
  const live=eventIn(emptyThread('jasper'),{kind:'chat',type:'tool.complete',profile:'jasper',sid:'studio',payload})
  const saved=toMessages([{role:'tool',...payload,text:'Added a task'}])[0]
  assert.deepEqual(JSON.parse(live.rows[0].result!),large)
  assert.deepEqual(cardsFor(live.rows[0]).map(c=>c.title),cardsFor(saved).map(c=>c.title))
  assert.equal(cardsFor(saved)[0]?.kind,'task')
  const giant=tool('draft_message',{app:'Mail',to:'A',body:'x'.repeat(530000)})
  assert.ok(giant.protectedTurn)
  assert.ok(!cardsFor(giant).some(c=>!c.readOnly))
})

test('compact history keeps a proposal readable and inert until its own result is available',()=>{
 const item={card_id:'demo-id',title:'Fictional agenda',pitch:'Draft a short summary'}
 const row={role:'tool',tool_call_id:'t1',name:'proactive_task_deck',args:{tasks:[item]},context:'',timestamp:41}
 const compact=toMessages([row])
 assert.equal(compact[0].outcomeUnavailable,true)
 assert.equal(compact[0].toolFailed,false)
 const preview=cardsFor(compact[0])[0]
 assert.equal(preview.title,item.title)
 assert.equal(preview.body,item.pitch)
 assert.equal(preview.readOnly,true)
 assert.deepEqual(cardChoices(preview),[])
 const confirmed={...row,content:JSON.stringify({ok:true,tasks:[item]})}
 const wrong=supplementDisplay(compact,[{...confirmed,tool_call_id:'other'}])
 assert.ok(wrong[0].outcomeUnavailable)
 const accepted=supplementDisplay(compact,[confirmed])
 assert.equal(accepted[0].outcomeUnavailable,undefined)
 assert.equal(cardsFor(accepted[0])[0].kind,'proactive')
 const failed=supplementDisplay(compact,[{...row,is_error:true}])
 assert.equal(failed[0].toolFailed,true)
 assert.equal(failed[0].outcomeUnavailable,undefined)
 assert.deepEqual(cardsFor(failed[0]),[])
})

test('comparison terms retain negative restrictions, amounts and individual flight legs',async()=>{
 const {comparisonTerms}=await import('../src/shared/cardActions')
 const flight=cardsFor(tool('show_flights',{currency:'USD',flights:[{airline:'Air',origin:'ORD',destination:'SEA',price:179,url:'https://example.org',refundable:false,segments:[{from:'ORD',to:'SEA',departure:'09:00',arrival:'11:10'}]}]}))[0]
 assert.deepEqual(comparisonTerms(flight),['Refundable · No','ORD · 09:00 · SEA · 11:10'])
 const hotel=cardsFor(tool('show_hotels',{currency:'USD',hotels:[{name:'Bay',url:'https://example.org',fees:20,breakfast_included:false}]}))[0]
 assert.deepEqual(comparisonTerms(hotel),['Breakfast included · No','Fees · $20.00'])
 const product=cardsFor(tool('show_products',{currency:'USD',products:[{store:'Studio',title:'Notebook',url:'https://example.org',was:12,options:[{name:'Color',value:'Blue'}]}]}))[0]
 assert.deepEqual(comparisonTerms(product),['Previously · $12.00','Color · Blue'])
})

test('draft copies and thread labels are reviewed, serialized once and cannot inject another header', async () => {
  const args = {app:'Email', to:'June', cc:['Milo','Dana'], bcc:'Lee\nPat', subject:'Studio', body:'Welcome', thread_ref:'case-42'}
  const card=cardsFor(tool('draft_message',args))[0]
  const id=await cardId(card)
  assert.deepEqual(card.details,['Cc: Milo, Dana','Bcc: Lee, Pat','Thread: case-42','Subject: Studio'])
  assert.equal(cardMessage(card,id,cardChoices(card)[0],args.body),
    '[Hermes HQ draft '+id+': send]\nSend this to June (Email) exactly as written:\nCc: Milo, Dana\nBcc: Lee, Pat\nThread: case-42\nSubject: Studio\n\nWelcome')
  for (const bad of [{cc:[false]},{bcc:'Hidden\u202eName'},{to:{name:'June'}},{subject:'A\nBcc: Another'}]) {
    const m=cardsFor(tool('draft_message',{...args,...bad}))[0]
    assert.deepEqual(cardChoices(m).map(c=>c.action),['skip'])
  }
})

test('external replies keep unsupported actions and ambiguous thread references non-actionable',()=>{
  const args={app:'Slack',where:'#studio',body:'Review?',reply_to:{thread_id:'workspace\nother'}}
  for (const bad of [args,{...args,reply_to:null,action:'archive'}, {...args,can_reply:false}]) {
    const card=cardsFor(tool('notify_message',bad))[0]
    assert.deepEqual(cardChoices(card),[])
  }
})
