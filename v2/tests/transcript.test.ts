import {test} from 'node:test'
import assert from 'node:assert/strict'
import {saveCommand,shareMessage,transcriptFilename,transcript,wholeChat} from '../src/shared/transcript'
import {toMessages} from '../src/shared/messages'
import type {Message} from '../src/shared/types'

const input:Message = {role:'user',time:1,id:'one',text:'[Hermes HQ ask a-abcdef12: other]\nKeep this\n\n<memory-context>fictional-hidden</memory-context>'}
const output:Message = {role:'assistant',time:2,id:'two',text:'<think>private analysis</think>**Visible reply**\n\nFile me at ada@example.test\napi_key="fictional_value"\nCall +1 202-555-0187\nhttps://site.test/path?token=unlisted\n',args:'raw arguments',thought:'no scratch',result:'tool output',files:[{id:'att',path:'/Users/fixture/private/brief.pdf',bytes:4,mime:'application/pdf',url:'https://site.test/private?signature=abstract',name:'brief.pdf'}]}
const draft=toMessages([{role:'tool',name:'draft_message',args:{app:'Slack',to:'#demo',body:'Review this',secret:'hidden tool'},tool_call_id:'c',content:'{"ok":true}'}])[0]

test('export uses only visible conversation copy and card text, with consistent redaction in all formats',()=>{
  for(const format of ['md','html','json'] as const){
    const rows:Message[]=[input,output,draft,{...input,delivery:'failed',text:'unsent'}, {...output,commentary:true,text:'action narration'}, {...input,role:'note',text:'Control plane'}]
    const raw=transcript(rows,'Jasper',{format,redact:false})
    assert.match(raw,/Keep this/)
    assert.match(raw,/Visible reply/)
    assert.match(raw,/brief\.pdf/)
    assert.match(raw,/Review this/)
    assert.doesNotMatch(raw,/hidden tool|Hermes HQ|a-abcdef|memory-context|fictional-hidden|private analysis|Users|signature|raw arguments|tool output|no scratch|unsent|action narration|Control plane/)
    const cleaned=transcript(rows,'Jasper',{format,redact:true})
    assert.match(cleaned,/Keep this/)
    assert.match(cleaned,/Visible reply/)
    assert.doesNotMatch(cleaned,/Jasper|ada|example\.test|555-0187|fictional_value|brief\.pdf|unlisted|private analysis|hidden tool/)
    if(format==='json')assert.equal(JSON.parse(cleaned).messages.length,3)
  }
})
test('an answer shares its own text, with tab-separated tables and fenced whitespace intact',()=>{
  const text='## Result\n- **Two** and [three](https://example.test)\n\n|City|State|\n|---|---|\n|Chicago|IL|\n\n```txt\n  `code`\n```'
  assert.equal(shareMessage({...output,text,files:undefined}),'Result\n• Two and three (https://example.test)\n\nCity\tState\nChicago\tIL\n\n  `code`')
  assert.throws(()=>shareMessage({...input,pending:true}))
  assert.throws(()=>shareMessage({...input,role:'tool',name:'proxy'}))
  const html=transcript([{...output,text:'<script>void 0</script>![pic](https://example.test/file)'}],'&<Jasper>',{format:'html',redact:false})
  assert.doesNotMatch(html,/<script>|<img|https:\/\/example.test|<Jasper>/)
  assert.match(html,/&amp;&lt;Jasper&gt;/)
})
test('save accepts HQ aliases, keeps extensions, drops directory components and refuses ambiguous commands',()=>{
  assert.deepEqual(saveCommand('redact .notes.md Markdown'),{redact:true,format:'md',filename:'.notes.md'})
  assert.equal(saveCommand('').format,'json')
  assert.equal(saveCommand('snapshot --redact').redact,true)
  assert.throws(()=>saveCommand('md html'))
  assert.throws(()=>saveCommand('a b'))
  assert.throws(()=>saveCommand('--unsafe'))
  assert.equal(transcriptFilename('..\\..\\path/.safe.md','html'),'safe.html')
  assert.equal(transcriptFilename('NUL.json','json'),'Conversation.json')
  assert.ok(Buffer.byteLength(transcriptFilename('🙂'.repeat(300),'md'))<=240)
})
test('the first message survives paging and a stale, stalled or incomplete read fails closed',async()=>{
  const page={rows:[output],next:'first'}
  const both=await wholeChat(page,async()=>({rows:[input,output]}),()=>true)
  assert.deepEqual(both,[input,output])
  await assert.rejects(wholeChat(page,async()=>page,()=>true),/entire/)
  await assert.rejects(wholeChat(page,async()=>({rows:[],reset:true}),()=>true),/changed/)
  let valid=true
  await assert.rejects(wholeChat(page,async()=>{valid=false;return {rows:[]}},()=>valid),/changed/)
})

test('Markdown exports preserve inline and fenced code literally, with separate rules for prose and HTML',()=>{
 const text=[
   '<think>hidden thought</think>Sample: `<think>literal</think>`. <b>Prose</b>',
   'Use ``a ` tick and <b>`` here. ![outside](https://example.invalid/image)',
   '\n~~~html','<code>![example](url)</code>','~~~',
   '\n```xml','<think>code_sample</think>','```',
   '\nUnmatched ` and <script>sample()</script>'
 ].join('\n')
 const row={...output,text,files:undefined}
 const md=transcript([row],'Jasper',{format:'md',redact:false})
 assert.ok(md.includes('`<think>literal</think>`'))
 assert.ok(md.includes('``a ` tick and <b>``'))
 assert.ok(md.includes('<code>![example](url)</code>'))
 assert.ok(md.includes('<think>code_sample</think>'))
 assert.ok(md.includes('&lt;b>Prose&lt;/b>'))
 assert.doesNotMatch(md,/hidden thought|<script>|https:\/\/example.invalid/)
 const html=transcript([row],'Jasper',{format:'html',redact:false})
 assert.doesNotMatch(html,/<script>|<think>|<code>|hidden thought/)
 assert.match(html,/&lt;think&gt;literal/)
})

test('export and Share keep the person’s literal reasoning tags and omit assistant reasoning', () => {
  const person = {...input,text:'What does <think>example</think> mean?\n\n<memory-context>private</memory-context>'}
  const reply = {...output,text:'<think>scratch</think>Here is the answer.',files:undefined}
  const draft = {...input,text:'[Hermes HQ draft d-abcdef12: send]\nSend this to #example exactly as written:\n\nPrivate message.'}
  assert.equal(shareMessage(draft),'Send it')
  assert.equal(shareMessage(person),'What does <think>example</think> mean?')
  assert.equal(shareMessage(reply),'Here is the answer.')
  for (const format of ['md','html','json'] as const) {
    const saved = transcript([person,reply],'Jasper',{format,redact:false})
    assert.match(saved,/example/)
    assert.match(saved,/Here is the answer/)
    assert.doesNotMatch(saved,/private|scratch|memory-context/)
  }
})

test('shared text keeps every character of code, file patterns and arithmetic',()=>{
  const share=(text:string)=>shareMessage({...output,text,files:undefined})
  assert.equal(share('Edit `__init__.py` next.'),'Edit __init__.py next.')
  assert.equal(share('Use `*args` and `**kwargs` or `**opts`.'),'Use *args and **kwargs or **opts.')
  assert.equal(share('Run `ls *.ts *.js` now'),'Run ls *.ts *.js now')
  assert.equal(share('Link `[a](https://example.test)` and ``a `b` c``'),'Link [a](https://example.test) and a `b` c')
  assert.equal(share('The area is 2 * 3 * 4 units, or 2 ** 3 ** 1.'),'The area is 2 * 3 * 4 units, or 2 ** 3 ** 1.')
  assert.equal(share('**Bold `x_y_z`**, *soft*, _quiet_, ~~gone~~ and snake__case__name'),'Bold x_y_z, soft, quiet, gone and snake__case__name')
  assert.match(transcript([{...output,text:'`__init__.py`',files:undefined}],'Jasper',{format:'html',redact:false}),/__init__\.py/)
})
