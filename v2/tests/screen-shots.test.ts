import assert from 'node:assert/strict'
import test from 'node:test'
import {captureSource,ScreenShots} from '../electron/screenShots'
import {GatewayHttpError} from '../electron/gatewayHttp'
import {screenSteps} from '../src/shared/screenActions'
import {toMessages} from '../src/shared/messages'

const path='/fiction/cache/images/computer_use_234.png'
const inline='data:image/png;base64,iVBORw0KGgo='
const image={content:[{image_url:{url:inline}}]}
const base={name:'computer_use',tool_call_id:'c-1',timestamp:1710000000,role:'tool',result:image}
test('screen captures accept tool evidence only, prefer a stable path, and exclude hidden steps, links and traversal',()=>{
 assert.equal(captureSource(base),inline)
 assert.equal(captureSource({...base,result:JSON.stringify(image)}),inline)
 assert.equal(captureSource({...base,result:{...image,meta:{screenshot_path:path}}}),path)
 assert.equal(captureSource({...base,summary:'Screenshot saved to '+path}),path)
 for(const data of [{channel:'analysis'},{phase:'analysis'},{display_content:''},{is_error:true},{display_kind:'internal'},{display_metadata:{model_only:true}},{name:'write_file'}])assert.equal(captureSource({...base,...data}),undefined)
 for(const f of ['file:///tmp/x.png','https://invalid/a.png','/tmp/file.exe','/var/../tmp/x.png','//outside/a.png','\x00/tmp/t.png'])
  assert.equal(captureSource({...base,result:{screenshot_path:f}}),undefined)
 assert.equal(captureSource({...base,result:{content:[{image_url:'data:image/svg+xml;base64,AA=='}]}}),undefined)
})
test('step and list share tokens, never read from another profile and distinguish expiry from a failed refresh',async()=>{
 let owner='Jasper'
 let pages=0
 let state='ok'
 const store=new ScreenShots(async q=>{
  assert.equal(q.profile,'jasper')
  if(state==='busy')throw Error()
  if(q.path.endsWith('/sessions'))return {sessions:[{id:'new',profile:'atlas',last_active:20},{id:'this/chat',profile:'jasper',last_active:5}]}
  assert.equal(q.path,'/api/sessions/this%2Fchat/messages')
  pages++
  return {messages:[base,{...base,display_kind:'hidden',tool_call_id:'hidden'},
    {...base,name:'browser_navigate',args:{url:'https://example.invalid/read?private=hide'},result:{screenshot_path:path},timestamp:1720000000,tool_call_id:'c-2'}]}
 },async(profile,sid,file)=>{
  assert.deepEqual([profile,sid,file],['jasper','this/chat',path])
  if(state==='owner'){owner='Atlas';return Buffer.from('89504e470d0a1a0a','hex')}
  throw new GatewayHttpError(404)
 },profile=>profile==='jasper'?owner:undefined)
 const step=toMessages([base as never],undefined,row=>store.capture('jasper','this/chat',row))[0]
 assert.ok(step.screenCapture)
 const result=await store.command({action:'list',profile:'jasper'})
 assert.ok('items' in result)
 assert.equal(result.items.length,2)
 assert.equal(result.items[1].token,step.screenCapture)
 assert.equal(result.items[0].caption,'Opened example.invalid')
 assert.ok(!JSON.stringify(result).includes(path))
 await store.command({action:'list',profile:'jasper'})
 assert.equal(pages,1)
 const q={action:'read' as const,token:result.items[0].token}
 assert.deepEqual(await store.command(q),{expired:true})
 assert.deepEqual(await store.command({action:'read',token:step.screenCapture}),{data:inline})
 state='busy'
 assert.ok('unavailable' in await store.command({action:'list',profile:'jasper'}))
 await assert.rejects(store.command({action:'list',profile:'other'}))
 state='owner'
 await assert.rejects(store.command(q))
 await assert.rejects(store.command({action:'read',token:step.screenCapture}))
 owner='Jasper'
 store.forget('jasper','this/chat')
 await assert.rejects(store.command(q))
})
test('grouped computer steps say what happened without the typed text or code',async()=>{
 const secret='hunter2-example'
 const steps=[{action:'click',element:3},{action:'type',text:secret},{action:'key',keys:secret},{action:'scroll'},{action:'teleport',text:secret}]
 const shot=async(args:unknown)=>{
  const store=new ScreenShots(async()=>{throw Error()},async()=>Buffer.alloc(0),()=>'owner')
  store.capture('ivy','chat',{...base,args})
  const result=await store.command({action:'list',profile:'ivy'})
  return 'items' in result?result.items[0].caption:''
 }
 assert.equal(await shot({action:'run_steps',app:'Notes',steps}),'Did 5 steps in Notes')
 assert.equal(await shot(JSON.stringify({action:'run_steps',steps:steps.slice(0,1)})),'Did 1 step')
 assert.equal(await shot({action:'program',code:'type("'+secret+'")'}),'Ran a set of screen steps')
 assert.equal(await shot({action:'double_click'}),'Double-clicked')
 assert.equal(await shot({action:'teleport'}),'Used the computer')
 const detail=screenSteps('computer_use',JSON.stringify({action:'run_steps',steps}))
 assert.deepEqual(detail,['Clicked','Typed','Pressed keys','Scrolled','Used the computer'])
 assert.deepEqual(screenSteps('computer_use','{"action":"run_steps","steps":[{"ac… (truncated)'),[])
 assert.deepEqual(screenSteps('terminal',JSON.stringify({action:'run_steps',steps})),[])
})
