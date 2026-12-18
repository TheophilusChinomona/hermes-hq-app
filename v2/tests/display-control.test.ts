import test from 'node:test'
import assert from 'node:assert/strict'
import {displayRemoteUrl,isViewerInput} from '../electron/screen'
import {displayText,displayKeys,sendChord} from '../src/shared/displayKeys'

test('display destinations stay on the signed-in service and carry only the display ticket',()=>{
 const base='https://studio.example.invalid:3344/gateway/'
 const path='/api/display/ws'
 assert.equal(displayRemoteUrl(base,path,'a&b').href,'wss://studio.example.invalid:3344/gateway/api/display/ws?display_ticket=a%26b')
 for(const bad of ['http://host','https://name@host',base+'?p=1',base+'#x'])assert.throws(()=>displayRemoteUrl(bad,path,'x'))
 for(const bad of ['/','wss://other/',path+'?p=1','//outside'])assert.throws(()=>displayRemoteUrl(base,bad,'x'))
 for(const id of [4,5,6,250,255])assert.equal(isViewerInput(Uint8Array.of(id).buffer),true)
 for(const id of [0,2,3,82])assert.equal(isViewerInput(Uint8Array.of(id).buffer),false)
})
test('the screen keyboard preserves each Unicode scalar, releases modifiers in reverse and maps control keys',()=>{
 assert.deepEqual(displayText('A\t\r\nÅ🌱'),[65,0xff09,0xff0d,197,0x0101f331])
 const out:number[]=[]
 sendChord((k,down)=>out.push(down?k:-k),displayKeys.F12,['Meta','Ctrl'])
 assert.deepEqual(out,[0xffe3,0xffeb,0xffc9,-0xffc9,-0xffeb,-0xffe3])
})
