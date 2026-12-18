import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {BrowserHistory} from '../electron/browserHistory'
import {savedURL} from '../src/shared/browser'

const vault={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s).reverse(),decryptString:(b:Buffer)=>Buffer.from(b).reverse().toString()}
test('addresses and selection survive a restart, pins belong to one profile, drafts restore pins alone',t=>{
  const root=mkdtempSync(join(tmpdir(),'hq-pages-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const owner={profile:'studio',sid:'sample'}
  const restore={...owner,action:'restore',scope:'mock',remember:true,signIns:false} as const
  const url='https://project.test/plan?week=2#review'
  const pinned='https://project.test/'
  let path='example'
  const initial=new BrowserHistory(root,vault,()=>path)
  initial.perform({...owner,action:'pin',url:'https://PROJECT.test',enabled:true})
  initial.perform({...owner,action:'save',pages:[url,pinned,'file:///unsafe','https://user:password@test.com'],active:url})
  assert.ok(!readFileSync(join(root,'browser-tabs.bin')).includes('project.test'))
  const book=new BrowserHistory(root,vault,()=>path)
  assert.deepEqual(book.perform(restore),{pins:[pinned],pages:[pinned,url],active:url})
  for(const sid of ['other',undefined])assert.deepEqual(book.perform({...restore,sid}).pages,[pinned])
  assert.deepEqual(book.perform({...restore,profile:'jasper'}).pages,[])
  assert.deepEqual(book.perform({...restore,remember:false}).pages,[pinned])
  assert.deepEqual(new BrowserHistory(join(root,'separate'),vault,()=>path).perform(restore).pages,[])
  path='elsewhere'
  assert.deepEqual(book.perform(restore).pages,[])
  path='example'
  assert.deepEqual(book.perform({...owner,action:'forget'}).pages,[pinned])
  assert.deepEqual(book.perform({...owner,action:'pin',url:pinned,enabled:false}).pages,[])
})
test('page history rejects local files, embedded credentials and one-time URLs',()=>{
  for(const raw of ['file:///x','ftp://x','https://a:x@test.org','https://site.test/?code=unique','https://site.test/#access_token=example','https://site.test/logout','https://site.test/oauth/callback'])assert.equal(savedURL(raw),undefined)
  assert.equal(savedURL('https://Site.test'),'https://site.test/')
})
