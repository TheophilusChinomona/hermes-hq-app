import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,rename,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {MediaStreams,mediaRange} from '../electron/mediaStreams'
test('seeking supports closed, suffix and open ranges and rejects invalid ranges',()=>{
  assert.deepEqual(mediaRange(null,7),{start:0,end:6})
  assert.deepEqual(mediaRange('bytes=0-4',7),{start:0,end:4})
  assert.deepEqual(mediaRange('bytes=1-77',7),{start:1,end:6})
  assert.deepEqual(mediaRange('bytes=-3',7),{start:4,end:6})
  assert.deepEqual(mediaRange('bytes=6-',7),{start:6,end:6})
  for(const range of ['bytes=7-','bytes=-','bytes=-0','bytes=-3,4-7','bytes=3-2','bytes=1e5-'])assert.equal(mediaRange(range,7),undefined)
})
test('media reads are scoped to the opened descriptor and revoked independently of other windows',async t=>{
  const root=await mkdtemp(join(tmpdir(),'hq-recording-'))
  const sessions=new MediaStreams(),other=new MediaStreams()
  t.after(async()=>{sessions.clear();other.clear();await rm(root,{recursive:true,force:true})})
  const source=join(root,'recording.wav')
  await writeFile(source,'first recording')
  const data=await sessions.open(source,'audio/wav')
  const url=data.data!
  const req=new Request(url,{headers:{range:'bytes=6-9'}})
  assert.equal((await other.serve(req)).status,404)
  assert.equal((await sessions.serve(new Request(url.replace('preview','other')))).status,404)
  assert.equal((await sessions.serve(new Request(url,{method:'POST'}))).status,404)
  const partial=await sessions.serve(req)
  assert.equal(partial.status,206)
  assert.equal(partial.headers.get('content-range'),'bytes 6-9/15')
  assert.equal(await partial.text(),'reco')
  assert.equal(await other.memoAudio(data.ticket!),undefined)
  assert.equal(await sessions.memoAudio(source),undefined)
  const movie=await sessions.open(source,'video/mp4')
  assert.equal(await sessions.memoAudio(movie.ticket!),undefined)
  sessions.release(movie.ticket!)
  await rename(source,source+'.old')
  await writeFile(source,'other recording')
  assert.equal(await (await sessions.serve(new Request(url))).text(),'first recording')
  assert.equal((await sessions.serve(new Request(url,{headers:{range:'bytes=100-'}}))).status,416)
  assert.equal(new TextDecoder().decode(await sessions.memoAudio(data.ticket!)),'first recording')
  sessions.release(data.ticket!)
  assert.equal(await sessions.memoAudio(data.ticket!),undefined)
  assert.equal((await sessions.serve(req)).status,404)
  await symlink(source,source+'.alias')
  await assert.rejects(sessions.open(source+'.alias','audio/wav'))
  await assert.rejects(sessions.open(source,'text/html'))
})
