import {threadCaption} from '../src/shared/userText'
import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {threadSeed,seededInput,threadBody,threadNote,threadLinks,threadsFor,anchoredAt,acceptsBusy,busyTTL,canQueueToThread} from '../src/shared/threads'
import type {Message,Thread} from '../src/shared/types'
const row=(i:number,text:string,role:Message['role']=i%2?'user':'assistant'):Message=>({id:'row:'+i,role,time:i*1000,text})
test('thread seeds end on the chosen message and never include partial work, protected prompts or control rows',()=>{
 const items:Message[]=[row(1,'Start'),row(2,'Attached'),{...row(3,'private'),protectedTurn:true},
   row(4,'tool result','tool'),{...row(5,'working','assistant'),pending:true},row(6,'Continue','user'),row(7,'Too late')]
 const seed=threadSeed(items,6,true)
 assert.deepEqual(seed.map(m=>m.role),['user','assistant','user','assistant'])
 assert.match(seed.at(-1)!.text,/still working.*\[thread anchor: row 6\]/)
 const text=seededInput('Follow up',seed)
 assert.equal(threadCaption(text),'Follow up')
 assert.doesNotMatch(text,/private|tool result|Too late|assistant:\nworking/)
 assert.ok(text.endsWith('</thread-context>\n\nFollow up'))
 assert.throws(()=>threadSeed(items,99,false),/starting message/)
 assert.deepEqual(threadBody([row(1,'Start'),row(2,seed.at(-1)!.text),row(3,'Visible')]).map(r=>r.id),['row:3'])
 assert.equal(anchoredAt(items,'row:5')?.id,'row:2')
})
test('unicode-safe context budgets include at most 24 rows and one note, and clip the middle of long turns',()=>{
 const items=Array.from({length:90},(_,i)=>row(i+1,'🧭'.repeat(5000)+'Tail'))
 const seed=threadSeed(items,90,false)
 assert.ok(seed.length<=25)
 assert.ok(seed.map(r=>Array.from(r.text).length).reduce((a,b)=>a+b,0)<16200)
 assert.ok(seed[0].text.endsWith('Tail'))
 assert.match(seed[0].text,/\[…\]/)
 const note=threadNote([items])!
 assert.ok(note.length<=2400)
 assert.ok(!note.includes('�'))
 assert.equal(threadNote([[{...items[0],pending:true}]]),undefined)
})
test('native links keep profile and parent ownership, distinct siblings, and a bounded busy stretch',()=>{
 const first={storedId:'first',profile:'a',parentId:'main',startedAt:10,anchorRow:1}
 const links=[first,{...first,storedId:'other',startedAt:20},{...first,profile:'b'},{...first,parentId:'other'},{...first,anchorRow:'bad'}]
 assert.equal(threadLinks(links).length,3)
 const t={profile:'a',sid:'main',rows:[row(1,'Start')],running:true,busyThread:{key:'a::first',at:100}} as Thread
 const index=threadsFor({sessionPrefs:{botThreads:links},replyLinks:{}},t)
 assert.deepEqual(index.map(i=>i.key),['a::first','a::other'])
 assert.notEqual(index[0].ref,index[1].ref)
 assert.equal(acceptsBusy(t,99+busyTTL),true)
 assert.equal(acceptsBusy(t,100+busyTTL),false)
 assert.equal(acceptsBusy({...t,running:false},125),false)
 assert.equal(canQueueToThread('/save something'),false)
 assert.equal(canQueueToThread('New message'),true)
})
