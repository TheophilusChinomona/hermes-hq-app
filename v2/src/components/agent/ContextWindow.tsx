import { uiText } from '../../shared/localization'
import type {SettingDraft} from '../../shared/agent'
import {parseWindow,sizeLabel,sizes} from '../../shared/contextWindow'
import {Select,useResource} from '../ui'
export function ContextWindow({text,label,profile,update,compression}:{
  text:string;label:string;profile:string;update:(v:SettingDraft)=>void;compression:()=>void
}){
 const info=useResource(()=>window.hq.call('modelContext',{profile}),[profile])
 const own=info.value?.automatic
 const value=parseWindow(text).value
 const smaller=sizes.filter(n=>!own||n<own)
 const selected=value===0?'0':typeof value==='number'&&smaller.includes(value)?String(value):'custom'
 return <div className="context-input">
   <div>
     <Select label={uiText("Context window preset")} value={selected} options={[
       ['0',uiText("Automatic")],...smaller.map((n):[string,string]=>[String(n),sizeLabel(n)]),['custom',uiText("Custom")]
     ]} change={v=>update(v==='custom'?parseWindow(''):parseWindow(v))}/>
     <input className="field number" aria-label={label} value={text} placeholder={uiText("Automatic")} autoComplete="off"
       onChange={e=>update(parseWindow(e.target.value))}/>
     <small>{uiText("tokens")}</small>
   </div>
   <small>{info.loading?'Detecting context window…':own?'Detected '+own.toLocaleString()+' tokens for this Bot’s default model.':'No detected context size reported.'} Applies to new chats.</small>
   {own&&typeof value==='number'&&value>own&&<small role="status">{uiText("This exceeds the model’s reported window. Long chats may fail before Hermes can summarize them.")}</small>}
   <button className="link" onClick={compression}>{uiText("Compression settings")}</button>
 </div>
}
