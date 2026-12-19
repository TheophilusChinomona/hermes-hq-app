import test from 'node:test'
import assert from 'node:assert/strict'
import {cardsFor} from '../src/shared/chatCards'
import {EditCache,displayExtras,editLines,matchChange,splitEdits} from '../src/shared/changedFiles'
import {chunks} from '../src/shared/chat-steps'
import {emptyThread,eventIn,toMessages} from '../src/shared/messages'
import type {Message} from '../src/shared/types'

const raw='  ┊ review diff\n\x1b[38;2;120;120;120ma/source/desk.md → b/source/desk.md\x1b[0m\n@@ -1 +1,2 @@\n\x1b[31m-Maple\x1b[0m\n+Oak\n+Ash'
const row:Message={role:'tool',id:'edit1',time:1,name:'patch',text:'Edited',result:'{"ok":true}',inlineDiff:raw,callId:'a'}
test('native and plain edits retain paths, summaries and bounded previews without terminal escapes',()=>{
  const cards=cardsFor(row)
  assert.equal(cards[0].title,'source/desk.md')
  assert.equal(cards[0].body?.includes('\x1b'),false)
  const {added,removed,more,lines}=editLines(raw)
  assert.deepEqual([added,removed,more],[2,1,false])
  assert.deepEqual(lines.map(v=>v.text),['−Maple','+Oak','+Ash'])
  const large=editLines('@@\n context\n'+'+row\n'.repeat(12))
  assert.equal(large.lines.length,8)
  assert.equal(large.added,12)
  assert.equal(large.more,true)
  assert.equal(large.lines[0].kind,'context')
  const both='--- a/heading\n+++ b/heading\n@@\n-A\n+B\n--- a/second\n+++ /dev/null\n@@\n-C'
  assert.deepEqual(splitEdits('',both).map(v=>v.path),['heading','second'])
  const patch='*** Begin Patch\n*** Add File: first\n+new\n*** Update File: second\n+another\n*** End Patch'
  assert.deepEqual(splitEdits('',patch).map(v=>v.path),['first','second'])
})
test('edited lines that start with -- or ++ are counted, and file headers are not',()=>{
  const sql='--- a/x.sql\n+++ b/x.sql\n@@ -1,3 +1,3 @@\n--- old comment\n ctx\n-b\n+++i;\n+c\n'
  const {lines,added,removed}=editLines(sql)
  assert.deepEqual([added,removed],[2,2])
  assert.deepEqual(lines.map(v=>v.text),['−-- old comment',' ctx','−b','+++i;','+c'])
  const twoFiles=sql+'--- a/y.sql\n+++ b/y.sql\n@@ -1 +0,0 @@\n--- gone\n\\ No newline at end of file'
  assert.deepEqual([editLines(twoFiles).added,editLines(twoFiles).removed],[2,3])
  const arrows='a/x → b/x\n@@ -1 +1 @@\n-A\n+B\na/y → b/y\n@@ -1 +1 @@\n-C\n+D'
  assert.deepEqual([editLines(arrows).added,editLines(arrows).removed],[2,2])
  const uncounted='--- a/x\n+++ b/x\n@@\n-A\n+B\n--- a/y\n+++ /dev/null\n@@\n-C'
  assert.deepEqual([editLines(uncounted).added,editLines(uncounted).removed],[1,2])
  const cut='--- a/x\n+++ b/x\n@@ -1,40 +1,40 @@\n-A\n+B\n--- a/y\n+++ b/y\n@@ -1 +1 @@\n-C\n+D'
  assert.deepEqual([editLines(cut).added,editLines(cut).removed],[2,2])
  assert.equal(editLines('--- old note\n+new').removed,1)
})
test('a single per-turn summary follows the answer, totals repeated edits, ignores failures and respects visibility',()=>{
  const rows:Message[]=[{...row,id:'bad',toolFailed:true},row,{...row,id:'edit2',args:'{"path":"agenda.md"}'},
    {...row,id:'edit3'},{id:'done',role:'assistant',text:'Finished.',time:2}]
  const groups=chunks(rows,false).groups
  assert.deepEqual(groups.map(g=>g.id),['done','changes:edit1'])
  const cards=groups[1].cards!
  assert.deepEqual(cards.map(c=>[c.title,c.edits]),[['source/desk.md',2],['agenda.md',1]])
  assert.equal(editLines(cards[0].body!).added,4)
  assert.equal(chunks(rows,false,undefined,{changes:'hidden'}).groups.length,1)
  assert.equal(chunks(rows,false,undefined,{busy:true}).groups.length,1)
  const next=chunks([...rows,{...row,id:'u',role:'user',text:'Next.'},{...row,id:'edit4'}],false)
  assert.deepEqual(next.groups.map(g=>g.id),['done','changes:edit1','u','changes:edit4'])
})
test('live edit display survives a compact same-session transcript without cross-Bot reuse',()=>{
  const extra=displayExtras('patch',{inline_diff:raw})
  const cache=new EditCache()
  cache.capture('studio','main','a','patch',extra)
  const rows=toMessages([{role:'tool',name:'patch',tool_call_id:'a',text:'Updated.'}])
  cache.apply('other','main',rows)
  cache.apply('studio','other',rows)
  assert.equal(rows[0].inlineDiff,undefined)
  cache.apply('studio','main',rows)
  assert.equal(rows[0].inlineDiff,raw)
  cache.clear('studio','main')
  const live=eventIn(emptyThread('studio'),{kind:'chat',type:'tool.complete',profile:'studio',sid:'main',
    payload:{name:'patch',tool_id:'a',inline_diff:raw,result:{ok:true}}})
  assert.equal(live.rows[0].inlineDiff,raw)
  assert.equal(displayExtras('read_file',{inline_diff:raw}).inlineDiff,undefined)
})
test('matching is literal, bounded by the user-selected folder and refuses ambiguous basenames',()=>{
  const paths=['desk.md','source/header.md','other/header.md','other/only.md']
  assert.equal(matchChange('./desk.md','/root',paths),'desk.md')
  assert.equal(matchChange('/root/source/header.md','/root',paths),'source/header.md')
  assert.equal(matchChange('header.md','/root',paths,'/root/source'),'source/header.md')
  assert.equal(matchChange('header.md','/root',paths),undefined)
  assert.equal(matchChange('only.md','/root',paths),'other/only.md')
  for(const path of ['/another/desk.md','../desk.md','source/.git/desk.md','/rooted/desk.md','~/.data/desk.md'])assert.equal(matchChange(path,'/root',paths),undefined)
})
