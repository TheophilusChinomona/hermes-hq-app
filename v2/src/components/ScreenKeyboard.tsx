import { uiText } from '../shared/localization'
import {useState,type RefObject} from 'react'
import type RFB from '@novnc/novnc'
import {displayText,sendChord,modifiers,displayKeys} from '../shared/displayKeys'

export function ScreenKeyboard({viewer}:{viewer:RefObject<RFB|undefined>}){
 const [held,hold]=useState<string[]>([])
 const [text,type]=useState('')
 function send(keys:number[]){
   const rfb=viewer.current
   if(!rfb||rfb.viewOnly)return
   for(const sym of keys)sendChord((code,down)=>rfb.sendKey(code,'',down),sym,held)
   hold([])
   type('')
 }
 return <div className="display-keyboard">
   <div role="group" aria-label={uiText("Key modifiers")}>
     {Object.keys(modifiers).map(key=><button key={key} className="secondary" aria-pressed={held.includes(key)}
       onClick={()=>hold(old=>old.includes(key)?old.filter(m=>m!==key):[...old,key])}>{key}</button>)}
     <select value="" aria-label={uiText("Send special key")} onChange={e=>send([displayKeys[e.target.value]])}>
       <option value="" disabled>{uiText("Special keys")}</option>
       {Object.keys(displayKeys).map(key=><option key={key}>{key}</option>)}
     </select>
   </div>
   <form onSubmit={e=>{e.preventDefault();if(text)send(displayText(text))}}>
     <input maxLength={500} aria-label={uiText("Type on computer")} placeholder={uiText("Type on computer")} autoCapitalize="none" autoComplete="off" spellCheck={false}
       value={text} onChange={e=>type(e.target.value)}/>
     <button className="secondary" disabled={!text}>{uiText("Send keys")}</button>
   </form>
 </div>
}
