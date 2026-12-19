import assert from 'node:assert/strict'
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import test from 'node:test'
import {ArtifactLibrary} from '../electron/artifactLibrary'
import {collectArtifacts,groupArtifacts,messageArtifacts} from '../src/shared/artifacts'
import {MediaStreams} from '../electron/mediaStreams'
import {RemoteFiles} from '../electron/remoteFiles'
import {RemoteFolders} from '../electron/remoteFolders'
import {responseBytes,type GatewayHttp} from '../electron/gatewayHttp'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {Message} from '../src/shared/types'
const target={profile:'atlas',sid:'studio',title:'Studio',time:2}
const message:Message={id:'a',time:2,role:'assistant',text:'[Plan](file:///tmp/Studio%20plan.md)'}
const encode=(b:Buffer)=>b.map(v=>v^47)
const cipher={isEncryptionAvailable:()=>true,encryptString:(v:string)=>Buffer.from(encode(Buffer.from(v))),decryptString:(b:Buffer)=>Buffer.from(encode(b)).toString()}
test('the shelf folds repeated file mentions per Bot, keeps source history and excludes working pictures and secrets',()=>{
  const records=collectArtifacts(target,[message,{...message,id:'b',time:5}])
  assert.equal(records.length,1)
  assert.equal(records[0].count,2)
  assert.equal(records[0].file.name,'Studio plan.md')
  const more=collectArtifacts({...target,sid:'review'},[message])
  const other=collectArtifacts({...target,profile:'jade'},[message])
  const items=groupArtifacts([...records,...more,...other])
  assert.equal(items.length,2)
  assert.equal(items[0].count,3)
  assert.equal(items[0].sources.length,2)
  const tool={...message,role:'tool' as const,name:'image_generate',result:JSON.stringify({paths:['/tmp/A.png','/tmp/B.png'],input:{file:'/tmp/private.png'}})}
  assert.deepEqual(messageArtifacts(tool).map(f=>f.name),['A.png','B.png'])
  assert.deepEqual(messageArtifacts({...tool,toolFailed:true}),[])
  assert.deepEqual(messageArtifacts({...tool,name:'computer_use',imagePath:'/tmp/picture.png'}),[])
  assert.deepEqual(messageArtifacts({...tool,name:'terminal',result:'MEDIA:/tmp/picture.jpg\n/tmp/hidden.png\nhttps://example.invalid/'}),[])
  assert.deepEqual(messageArtifacts({...message,text:'[Login](/home/me/.ssh/password.txt) /x/.hermes/profiles/mail/state/attachments/8/data.csv /home/me/.hermes/cache/images/input.png https://site.invalid/file?token=hidden'}),[])
  assert.deepEqual(messageArtifacts({...message,commentary:true}),[])
})
test('full index paginates without resuming chats and prunes only after a complete list, with at most three reads',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'library-'))
  try{
    let owner='first-account',active=0,max=0,fetched=0,failed=false,prune=false,reset=false
    const client={request:async(method:string,q:Record<string,string>)=>{
      assert(['session.transcript','session.list'].includes(method))
      if(method==='session.list'){
        if(failed&&q.cursor)throw Error('Disconnected')
        const rows=prune?[1]:q.cursor?[4,5]:[1,2,3,7]
        return {scope:'stored',sessions:rows.map(n=>({session_id:'s'+n,title:'Item '+n,cwd:'/studio',last_active_at:5,
          message_count:2,hidden:n===7})),next_cursor:prune||q.cursor?null:'next'}
      }
      fetched++
      max=Math.max(max,++active)
      await new Promise(done=>setTimeout(done,8))
      active--
      return {session_id:q.session_id,reset:!q.cursor||reset,rows:[{row_id:q.cursor?1:2,role:'assistant',text:q.cursor?'[Plan](/tmp/'+q.session_id+'.xlsx)':'[Letter](/tmp/'+q.session_id+'.md)'}],
        next_cursor:q.cursor?null:'earlier'}
    }} as unknown as GatewayClient
    const make=()=>new ArtifactLibrary(dir,cipher,()=>owner,()=>client)
    const library=make()
    const q={profile:'atlas'}
    const found=await library.list(q)
    assert.equal(found.items.length,10)
    assert.equal(max,3)
    assert.equal(fetched,10)
    const ref={...q,sid:'s3',path:'/tmp/s3.xlsx'}
    assert.equal(library.resolve(ref).file.name,'s3.xlsx')
    assert.throws(()=>library.resolve({...ref,path:'/tmp/s1.xlsx'}))
    assert.throws(()=>library.resolve({...ref,profile:'jasper'}))
    const [file]=await readdir(dir)
    assert(!(await readFile(join(dir,file))).includes('xlsx'))
    const second=make()
    assert.equal((await second.list({...q,cacheOnly:true})).items.length,10)
    assert.equal((await second.list(q)).items.length,10)
    assert.equal(fetched,10)
    reset=true
    const stale=await second.list({...q,force:true})
    assert.equal(stale.failed,5)
    assert.equal(stale.items.length,10)
    assert.equal(second.resolve(ref).file.name,'s3.xlsx')
    reset=false
    failed=true
    assert((await second.list(q)).cached)
    assert.equal(second.resolve(ref).file.name,'s3.xlsx')
    failed=false
    prune=true
    assert.equal((await second.list(q)).items.length,2)
    assert.throws(()=>second.resolve(ref))
    owner='new-account'
    assert.throws(()=>library.resolve(ref))
    assert.equal((await library.list({...q,cacheOnly:true})).items.length,0)
  }finally{await rm(dir,{recursive:true,force:true})}
})
test('remote media ranges and downloads use the selected profile, path and chat, never unverified paths',async()=>{
  const media=new MediaStreams()
  let owner='alice',stamp='one'
  const ref={profile:'atlas',sid:'studio',path:'/design/clip.mp4'}
  const calls:string[]=[]
  const files=new RemoteFiles(async q=>{
    assert.equal(q.path,'/api/fs/stat')
    return {size:5,stamp}
  },async(path,options)=>{
    calls.push(path)
    assert.equal(new Headers(options?.headers).get('Range'),'bytes=1-3')
    return new Response('123',{status:206,headers:{'content-range':'bytes 1-3/5','content-length':'3'}})
  },media,()=>owner)
  assert.throws(()=>files.check(ref))
  files.track(ref.profile,ref.sid,[{...message,text:'[Clip](/design/clip.mp4)'}])
  assert.throws(()=>files.check({...ref,sid:'changed'}))
  const preview=await files.preview(files.check(ref))
  assert.equal(preview.type,'video')
  const read=()=>media.serve(new Request(preview.data!,{headers:{Range:'bytes=1-3'}}))
  assert.equal(await (await read()).text(),'123')
  assert.deepEqual(calls,['/api/fs/download?profile=atlas&path=%2Fdesign%2Fclip.mp4&session_id=studio'])
  stamp='two'
  assert.equal((await read()).status,502)
  assert.equal(calls.length,1)
  owner='bob'
  assert.throws(()=>files.check(ref))
  media.clear()
  await assert.rejects(responseBytes(new Response('overflow'),2),/too much/)
})
test('a remote reply picture checks its size before downloading from the original chat',async()=>{
  const ref={profile:'atlas',sid:'studio',path:'/design/photo.png'}
  const calls:string[]=[]
  let size=3
  const files=new RemoteFiles(async()=>({size}),async path=>{
    calls.push(path)
    return new Response('abc')
  },new MediaStreams(),()=>'alice')
  assert.throws(()=>files.check(ref))
  files.track(ref.profile,ref.sid,[{...message,files:[{id:'x',name:'photo.png',mime:'image/png',bytes:0,path:ref.path}]}])
  assert.equal((await files.replyImage(files.check(ref),10))?.data,'data:image/png;base64,YWJj')
  assert.deepEqual(calls,['/api/fs/download?profile=atlas&path=%2Fdesign%2Fphoto.png&session_id=studio'])
  size=11
  assert.equal(await files.replyImage(files.check(ref),10),undefined)
  assert.equal(calls.length,1)
})
test('remote folders bind profile, restrict nested Git changes and refuse traversal, switched roots and expired access',async()=>{
  let owner='alice'
  const http:GatewayHttp=async q=>{
    assert.equal(q.profile,'atlas')
    assert(q.includeDefaultProfile)
    switch(q.path){
    case '/api/fs/default-cwd':return {cwd:'/studio/work'}
    case '/api/fs/list':return {entries:[{name:'notes',isDirectory:true},{name:'doc.txt'},{name:'../escape'},{name:'.git'},{name:'elsewhere',path:'/elsewhere'},{name:'.env'}]}
    case '/api/fs/stat':return {path:q.query!.path,size:2}
    case '/api/fs/read-text':return {text:'ok'}
    case '/api/fs/git-root':return {root:'/studio'}
    case '/api/git/review/list':return {files:[{path:'work/review.md',status:'M',staged:true},{path:'work/gone.md',status:'D'},{path:'other.txt',status:'M'}]}
    case '/api/git/status':return {files:[{path:'work/review.md',staged:true,unstaged:true}]}
    case '/api/git/review/diff':
      assert.equal(q.query!.file,'work/review.md')
      return {diff:q.query!.staged==='true'?'stage':'work'}
    default:throw Error(q.path)
    }
  }
  const folders=new RemoteFolders(new RemoteFiles(http,async()=>{throw Error()},new MediaStreams(),()=>owner))
  const base=await folders.open('atlas')
  const item={...base,path:''}
  assert.deepEqual((await folders.list({...item,hidden:true})).map(i=>i.name),['notes','doc.txt'])
  assert.equal((await folders.preview({...item,path:'doc.txt'})).data,'ok')
  assert.deepEqual(await folders.changes(item),[{name:'review.md',code:'MM'},{name:'gone.md',code:' D'}])
  assert.deepEqual(await folders.diff({...item,name:'review.md'}),{staged:'stage',working:'work'})
  await assert.rejects(folders.diff({...item,name:'other.txt'}))
  for(const path of ['.git/index','a/../escape','../escape','/outside','C:\\file','a//note','a/.ssh/key'])await assert.rejects(folders.file({...item,path}))
  await assert.rejects(folders.file({...item,profile:'other',path:'doc.txt'}))
  owner='bob'
  await assert.rejects(folders.list({...item,hidden:false}))
  folders.clear()
  await assert.rejects(folders.changes(item))
})

test('workspace-relative user attachments retain the owning session and host path style', () => {
  const unexpected = async () => { throw Error('No network activity before opening a file') }
  let account = 'first'
  const files = new RemoteFiles(unexpected,unexpected,new MediaStreams(),()=>account)
  const attach = (path:string, cwd?:string, role:Message['role']='user') => {
    const file = {path, id:'path:'+path, name:'Reading list.txt', bytes:0, mime:'text/plain'}
    files.track('atlas','reading',[{...message,text:'',files:[file],role}],cwd)
    return file
  }
  const path = '.hermes/attachments/Reading list.txt'
  const ref = {profile:'atlas',sid:'reading',path:'/srv/desk/'+path}
  assert.equal(attach(path).path,path)
  assert.equal(attach(path,'relative').path,path)
  assert.equal(attach(path,'/srv/desk','assistant').path,path)
  assert.throws(()=>files.check(ref))
  for (const name of ['../other/plan.txt','..\\other\\plan.txt','private/../plan.txt','X:plan.txt','.hermes/config.yaml','secrets/.env']) {
    assert.equal(attach(name,'/srv/desk').path,name)
    assert.equal(attach(name,'C:\\Library').path,name)
  }
  assert.equal(attach(path,'/srv/desk').path,ref.path)
  assert.equal(files.check(ref).path,ref.path)
  assert.throws(()=>files.check({...ref,sid:'other'}))
  assert.throws(()=>files.check({...ref,profile:'someone'}))
  const windows = 'C:\\Library\\.hermes\\attachments\\Reading list.txt'
  assert.equal(attach(path,'C:\\Library').id,'path:'+windows)
  assert.equal(files.check({...ref,path:windows}).path,windows)
  account = 'second'
  assert.throws(()=>files.check(ref))
})
