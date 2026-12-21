export const modifiers:Record<string,number>={Shift:0xffe1,Ctrl:0xffe3,Alt:0xffe9,Meta:0xffeb}
export const displayKeys:Record<string,number>={
 Escape:0xff1b,Tab:0xff09,Return:0xff0d,Backspace:0xff08,Delete:0xffff,
 Left:0xff51,Up:0xff52,Right:0xff53,Down:0xff54,Home:0xff50,End:0xff57,'Page Up':0xff55,'Page Down':0xff56,
 ...Object.fromEntries(Array.from({length:12},(_,index)=>['F'+(index+1),0xffbe+index]))
}
export function sendChord(send:(sym:number,down:boolean)=>void,key:number,held:string[]){
 if(!Number.isInteger(key)||key<=0)return
 const prefix=Object.entries(modifiers).filter(([name])=>held.includes(name)).map(([,value])=>value)
 for(const sym of prefix)send(sym,true)
 send(key,true)
 send(key,false)
 for(const sym of prefix.reverse())send(sym,false)
}
export function displayText(value:string){
 return Array.from(value.replace(/\r/g,''),ch=>{
    if(ch==='\t')return displayKeys.Tab
    if(ch==='\n')return displayKeys.Return
    const n=ch.codePointAt(0)!
    return n>=32&&n<=126||n>=160&&n<=255?n:0x01000000+n
 })
}

// RFB ClientCutText carries Latin-1 bytes and a big-endian length.
export function cutText(text: string) {
  if (!text.length || text.length > 262144 || /[^\x01-\xff]/.test(text)) return
  const message = new Uint8Array(8 + text.length)
  message[0] = 6
  new DataView(message.buffer).setUint32(4, text.length)
  for (let i = 0; i < text.length; i++) message[8 + i] = text.charCodeAt(i)
  return message
}
