import test from 'node:test'
import assert from 'node:assert/strict'
import {blank,coordinate,photoPrompt,photoSize,revise,type Mark} from '../src/shared/photoMarkup'
import {attachmentOf} from '../src/shared/messages'
test('markup is independent of zoom, with bounded export resolution and reversible clearing',()=>{
  assert.deepEqual(coordinate(-1,1.2),{x:0,y:1})
  assert.deepEqual(photoSize(8192,4096),{width:4096,height:2048})
  assert.deepEqual(photoSize(300,420),{width:300,height:420})
  const pin:Mark={tool:'Pin note',color:'Blue',points:[{x:.4,y:.5}],note:'Fix\nthis label'}
  const marked=revise({...blank,note:'For Friday'},[pin,{...pin,note:''},{...pin,note:'Change font'}])
  assert.match(photoPrompt(marked),/For Friday\n1. Fix this label\n3. Change font/)
  assert.equal(photoPrompt(blank),'Please edit this image.')
  const cleared=revise(marked,[])
  const restored=revise(cleared,'undo')
  assert.deepEqual(restored.marks,marked.marks)
  assert.deepEqual(revise(restored,'redo'),cleared)
  let state=revise(restored,[pin])
  assert.deepEqual(state.after,[])
  for(let i=0;i<80;i++)state=revise(state,[pin])
  assert.equal(state.before.length,50)
})
test('media types distinguish pages, photo, video and audio formats',()=>{
  for(const [file,type] of Object.entries({'REPORT.HTM':'text/html','page.html':'text/html','clip.m4v':'video/mp4',
    'song.m4a':'audio/mp4','talk.opus':'audio/ogg','animation.webm':'video/webm','image.avif':'image/avif',
    'image.svg':'application/octet-stream','page.html.zip':'application/octet-stream'}))assert.equal(attachmentOf(file).mime,type)
})
