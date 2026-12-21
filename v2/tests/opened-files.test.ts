import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,realpath,rm,symlink,truncate,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {OpenedFiles,noteLinks} from '../electron/openedFiles'
import {workbookParts} from '../src/shared/workbook'
import {crc32,deflateRawSync} from 'node:zlib'

test('a note can open its own relative links inside the original folder only',async()=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'hq-note-')))
  try{
    const name='Index.md'
    const text='[Reads](Team%20notes.md#notes) [Link](alias.md) [Outside](../outside.md) [Hidden](.private.txt) [External](https://example.invalid/private.md)'
    const path=join(root,name)
    await writeFile(path,text)
    const peer=join(root,'Team notes.md')
    await writeFile(peer,'## Notes\nShared agenda')
    await symlink(peer,join(root,'alias.md'))
    const access=new OpenedFiles()
    const item=await access.local({name,data:text,size:text.length,type:'text'} as import('../src/shared/types').FilePreview,path)
    assert(item.sourceId)
    assert.deepEqual([...noteLinks(text,path,root).keys()],['Team notes.md','alias.md'])
    const result=await access.note(item.sourceId,'Team%20notes.md#notes')
    assert.equal(result.data,'## Notes\nShared agenda')
    assert.deepEqual(await access.bytes(result.sourceId!),await readFile(peer))
    for(const name of ['alias.md','../outside.md','unknown.md','https://example.invalid/private.md','file:///etc/secret.txt','.private.txt'])
      await assert.rejects(access.note(item.sourceId,name))
    access.close(item.sourceId)
    await assert.rejects(access.note(item.sourceId,'Team%20notes.md#notes'))
    await writeFile(peer,'Different document')
    await assert.rejects(access.bytes(result.sourceId!),/Reopen/)
    access.clear()
    await assert.rejects(access.bytes(result.sourceId!))
  }finally{await rm(root,{force:true,recursive:true})}
})
test('portable note links stay behind their Windows working folder boundary',()=>{
  const links=noteLinks('[A](../report.md#notes) [B](../../escape.txt)','C:\\Studio\\Design\\Overview.md','C:\\Studio')
  assert.deepEqual([...links.entries()],[['../report.md','C:\\Studio\\report.md']])
})
function pack(text:string,name='xl/workbook.xml',options:{claimed?:number;crc?:number}={}){
  const plain=Buffer.from(text)
  const data=deflateRawSync(plain),header=Buffer.alloc(30),index=Buffer.alloc(46),end=Buffer.alloc(22)
  const file=Buffer.from(name)
  header.writeUInt32LE(0x04034b50)
  header.writeUInt16LE(8,8)
  header.writeUInt32LE(options.crc??crc32(plain),14)
  header.writeUInt32LE(data.length,18)
  header.writeUInt32LE(options.claimed??plain.length,22)
  header.writeUInt16LE(file.length,26)
  index.writeUInt32LE(0x02014b50)
  header.copy(index,6,4)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1,8);end.writeUInt16LE(1,10)
  end.writeUInt32LE(index.length+file.length,12)
  end.writeUInt32LE(header.length+file.length+data.length,16)
  return Buffer.concat([header,file,data,index,file,end])
}
test('workbook parts enforce path, checksum, inflated length, XML and size limits',async()=>{
  const part='xl/workbook.xml'
  assert.equal(await workbookParts(pack('<book/>'))(part),'<book/>')
  assert.throws(()=>workbookParts(pack('<book/>','../workbook.xml')))
  assert.throws(()=>workbookParts(new Uint8Array(3)))
  await assert.rejects(workbookParts(pack('<!DOCTYPE book><book/>'))(part))
  await assert.rejects(workbookParts(pack('<book/>',part,{crc:0}))(part))
  await assert.rejects(workbookParts(pack('<book/>',part,{claimed:18000000}))(part))
  await assert.rejects(workbookParts(pack('Z'.repeat(60000),part,{claimed:8}))(part))
})

test('local Save a copy rechecks the source before replacing a destination and bounds large files',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'hq-copy-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const name='Notes.bin',path=join(root,name),dest=join(root,'copy.bin')
  const bytes=Buffer.alloc(1024*1024+1,48)
  bytes[bytes.length-1]=50
  await writeFile(path,bytes)
  const viewer=new OpenedFiles()
  const grant=async()=> (await viewer.local({name,type:'other',size:bytes.length} as import('../src/shared/types').FilePreview,path)).sourceId!
  const id=await grant()
  await viewer.saveCopy(id,dest)
  assert.deepEqual(await readFile(dest),bytes)
  await truncate(path,512*1024*1024+1)
  await assert.rejects(viewer.saveCopy(id,dest),/Reopen/)
  await assert.rejects(viewer.saveCopy(await grant(),dest),/512 MB/)
  assert.deepEqual(await readFile(dest),bytes)
})
