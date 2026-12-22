import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import type { Chunk } from '../shared/chat-steps'
import type { Thread } from '../shared/types'
import { modal,openBrowser,update, useHQ } from '../store'
import { Button } from './ui'
import { Bubble, ToolGroup } from './Message'
import { ResultCards } from './ResultCards'

export function ActivityGroup({group,chatKey,inThread}:{group:Chunk;chatKey:string;inThread?:boolean}){
 const language=useHQ(s=>s.prefs.language)
 const zone=useHQ(s=>s.prefs.timezone)
 const date=new Intl.DateTimeFormat(language||undefined,{timeZone:zone||undefined,hour:'numeric',minute:'2-digit'})
 return <details className="chat-update activity-group" data-mid={group.id}>
   <summary><ChevronDown size={14}/>{group.title}</summary>
   <div>
   {group.activity?.map(g=>{
     const at=g.message?.time || g.tools?.[0]?.time || g.source?.time
     return <div key={g.id} className="activity-member">
       {at ? <time dateTime={new Date(at).toISOString()}>{date.format(at)}</time>:null}
       <div>{g.cards && g.source ? <ResultCards chatKey={chatKey} cards={g.cards} source={g.source}/>:
       g.tools ? <ToolGroup rows={g.tools} notes={g.notes}/>:g.message && <Bubble m={g.message.author ? {...g.message,update:undefined} : g.message} chatKey={inThread?chatKey:undefined} join={false} focus={false}/>}</div>
     </div>
   })}
   </div>
 </details>
}

export function ChatNotices({thread,chatKey}:{thread:Thread;chatKey:string}){
 const notices=thread.attention
 const [now, tick]=useState(Date.now)
 const visible=notices?.filter(n=>!n.until||n.until>now)??[]
 const next=Math.min(...visible.map(n=>n.until??Infinity))
 useEffect(()=>{
   if(!Number.isFinite(next))return
   const timer=setTimeout(()=>tick(Date.now()),Math.max(0,next-Date.now()+1))
   return ()=>clearTimeout(timer)
 },[next])
 const page=thread.suggestedPage
 const claw=useHQ(s=>s.host?.engine==='openclaw')
 const browsing=!claw&&!thread.profile.startsWith('room:')&&thread.rows.some(row=>row.pending&&row.role==='tool'&&/^browser[._](?:navigate|click|snapshot|type|tabs|scroll|press|open|back|read|vision|console|get|wait|screenshot)/i.test(row.name||''))
 if(!visible.length&&!page&&!browsing)return null
 return <div className="chat-notices">
 {browsing&&<div role="status"><span>{uiText("Browsing…")}</span>
   <button className="pill small" onClick={()=>modal('watchBrowser',thread.profile)}>{uiText("Watch browser")}</button>
 </div>}
 {page&&<div role="status">
   <span className="ellipsis" title={page.url}>{[page.label,new URL(page.url).host].filter(Boolean).join(' · ')}</span>
   <button className="pill small" onClick={()=>{update(chatKey,{suggestedPage:undefined});void openBrowser(page.url)}}>{uiText("Open page")}</button>
   <Button label={uiText("Dismiss page suggestion")} plain icon={X} size={14} onClick={()=>update(chatKey,{suggestedPage:undefined})}/>
 </div>}
 {visible.map(n=><div key={n.key} role={n.level==='error'?'alert':'status'}>
    {n.detail?<details><summary>{n.text}</summary><p>{n.detail}</p></details>:<span>{n.text}</span>}
    <Button label={uiText("Dismiss notice")} plain icon={X} size={14} onClick={()=>update(chatKey,old=>({...old,attention:old.attention?.filter(item=>item.key!==n.key)}))}/>
 </div>)}
 </div>
}
