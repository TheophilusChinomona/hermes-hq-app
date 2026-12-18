import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {InstructionJournal} from '../electron/instructions'
import {allowsRead} from '../src/shared/readOnly'
const cipher={isEncryptionAvailable:()=>true,encryptString:(v:string)=>Buffer.from(v).reverse(),decryptString:(v:Buffer)=>Buffer.from(v).reverse().toString()}
test('an instruction draft survives relaunch only in its original profile and is never stored as plaintext',t=>{
 const root=mkdtempSync(join(tmpdir(),'hq-soul-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 let home='first'
 const reopen=()=>new InstructionJournal(root,cipher,()=>home)
 const profile='jasper',draft={original:'Earlier version',text:'First line\nKeep this whitespace\n '}
 const read={profile,action:'read' as const}
 reopen().perform({profile,action:'remember',draft})
 assert.ok(!readFileSync(join(root,'instruction-drafts.bin'),'utf8').includes(draft.text))
 assert.deepEqual(reopen().perform(read),draft)
 assert.equal(reopen().perform({...read,profile:'other'}),undefined)
 home='second'
 assert.equal(reopen().perform(read),undefined)
 home='first'
 reopen().perform({profile,action:'forget'})
 assert.equal(reopen().perform(read),undefined)
 assert.equal(allowsRead('instructions',{action:'remember'}),false)
 assert.equal(allowsRead('instructions',{action:'read'}),true)
})
