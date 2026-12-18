import {test} from 'node:test'
import assert from 'node:assert/strict'
import {LinkPreviews,publicAddress,pageMetadata} from '../electron/linkPreview'
import {previewURL} from '../src/shared/browser'

test('automatic previews only admit public HTTPS and leave protected destinations alone',()=>{
  for(const s of ['http://studio.example.org','https://n:p@site.org','https://admin.local','https://user.internal','https://localhost','https://127.0.0.1','https://[::1]','https://site.org:8443','https://site.org/auth/start','https://site.org/?ticket=private','https://site.org/path?access_token=user'])assert.equal(previewURL(s),undefined,s)
  for(const ip of ['0.0.0.0','10.0.0.1','192.168.2.1','100.68.0.4','172.19.0.3','169.254.169.254','127.1.2.3','224.0.0.1','::ffff:127.0.0.1','2001:db8::3','fd00::1','fe80::3','::1','2002:1234::2'])assert.equal(publicAddress(ip),false,ip)
  assert.equal(publicAddress('1.1.1.1'),true)
  assert.equal(publicAddress('2606:4700:4700::1111'),true)
  assert.equal(previewURL('https://design.example.org/article#private')?.href,'https://design.example.org/article')
})
test('standalone previews coalesce lookups, keep markup inert, drop fragments and reject private redirects',async()=>{
  const head='<title>Start</title><meta content="Project &amp; Studio" property="og:title"><link href="/studio.png" rel="icon">'
  const requests:string[]=[]
  const cache=new LinkPreviews(async(url,icon)=>{
    requests.push(url.href)
    return {url,mime:icon?'image/png':'text/html',data:icon?Buffer.from('89504e470d0a1a0a','hex'):Buffer.from(head)}
  })
  const page='https://design.example.org/article'
  const [one,two]=await Promise.all([cache.lookup(page),cache.lookup(page+'#abc')])
  assert.equal(one.title,'Project & Studio')
  assert.equal(one.icon?.startsWith('data:image/png;base64,'),true)
  assert.deepEqual(two,one)
  assert.deepEqual(await cache.lookup(page),one)
  assert.deepEqual(requests,[page,'https://design.example.org/studio.png'])
  const bad=new LinkPreviews(async url=>{
    requests.push(url.href)
    return {url,mime:'',data:Buffer.alloc(0),location:'https://localhost/private'}
  })
  assert.deepEqual(await bad.lookup(page),{})
  assert.equal(requests.length,3)
  assert.deepEqual(pageMetadata('<script><title>Unexpected</title></script><title>Rules &#x26; notes</title>'),{title:'Rules & notes',icon:''})
})
