import { paymentsAvailable } from '../shared/payments'
import { uiText } from '../shared/localization'
import {useRef,useState} from 'react'
import {ArrowDown,ArrowUp,Eye,EyeOff,GripVertical,X} from 'lucide-react'
import {modal,pref,useHQ} from '../store'
import {workPages} from '../workspace'
import {isDivider,moveRail,nativeIds,railAvailable,railLayout,defaultRail,saveRail,commitLayout,sidebarLayout,type RailLayout} from '../shared/rail'
import {desktopTools} from '../shared/clawSections'
import {railItem,retiredTools} from '../rail'
import {pluginPageId,pluginRows} from '../shared/pluginPages'
import {pinIcon} from './NavigationIcon'
import {Button,Dialog,Row,Toggle} from './ui'
import {usePluginPages} from '../pluginPages'
import './pin-editor.css'

export function PinEditor(){
 const prefs=useHQ(s=>s.prefs)
 const host=useHQ(s=>s.host)
 const [pinCounts,counts]=useState(prefs.pinCounts)
 const [draft,update]=useState(()=>sidebarLayout(prefs))
 const reset=useRef(false)
 const [undo,remember]=useState<{layout:RailLayout;reset:boolean}[]>([])
 const [status,announce]=useState('')
 const moving=useRef<string>('')
 const list=useRef<HTMLOListElement>(null)
 usePluginPages(true)
 const choices=[...workPages,...nativeIds.filter(id=>id!=='shopping'||paymentsAvailable()),...pluginRows(host?.pluginPages).map(p=>pluginPageId(p.name))].filter(id=>!draft.order.includes(id) && !retiredTools.some(tool=>tool===id) && (host?.engine==='openclaw'||id==='tasks'?railAvailable(id,host):!Object.hasOwn(desktopTools,id)))
 const {order,hidden}=draft
 function change(next:RailLayout,focus?:string,restoreDefaults=false){
    remember(history=>[...history.slice(-19),{layout:draft,reset:reset.current}])
    if(restoreDefaults)reset.current=true
    const pinned=saveRail(next)
    const layout=railLayout(pinned)
    update(layout)
    if(focus){
      const at=layout.order.indexOf(focus)
      announce(railItem(focus).label+' · '+(at+1)+' of '+layout.order.length)
      requestAnimationFrame(()=>{
        const child=list.current?.children[at] as HTMLElement|undefined
        if(!child)return
        if(!child.contains(document.activeElement))child.focus({preventScroll:true})
        child.scrollIntoView({block:'nearest'})
      })
    }
 }
 function add(id:string){
    if(id==='separator'){
      let i=1
      while(order.includes('separator-'+i))i++
      id='separator-'+i
    }
    change({order:[...order,id],hidden},id)
 }
 function move(id:string,to:number){change(moveRail(draft,order.indexOf(id),to),id)}
 return <Dialog header label={uiText("Edit pins")} className="pin-editor"
    footer={<>
      <button className="link" onClick={()=>change(railLayout(defaultRail(host)),undefined,true)}>{uiText("Reset pins")}</button>
      <button className="secondary" disabled={!undo.length} onClick={()=>{
        const before=undo.at(-1)
        if(!before)return
        update(before.layout)
        reset.current=before.reset
        remember(undo.slice(0,-1))
        announce('Pin change undone')
      }}>{uiText("Undo")}</button>
      <button className="secondary" onClick={()=>modal()}>{uiText("Cancel")}</button>
      <button className="primary" onClick={()=>{pref({...commitLayout(prefs,draft,reset.current),pinCounts});modal()}}>{uiText("Done")}</button>
    </>}>
    <div className="dialog-body">
      <p className="hint">Arrange the sidebar for {host?.gatewayName||uiText("Local Hermes")}. Drag or use the arrows. Keep Chat or Sessions visible.</p>
      <Row detail={uiText("Show how many unmuted Bots have unread chats.")} right={<Toggle label={uiText("Always Show Counts")} on={pinCounts} change={counts}/>}>{uiText("Always Show Counts")}</Row>
      <div className="pin-add">
       <select aria-label={uiText("Add destination")} value="" disabled={order.length>=100} onChange={e=>add(e.target.value)}>
        <option value="" disabled>{uiText("Add destination")}</option>
        {choices.map(id=><option value={id} key={id}>{railItem(id).label}{!railAvailable(id,host)?' · Unavailable':''}</option>)}
       </select>
       <button className="secondary" disabled={order.length>=100} onClick={()=>add('separator')}>{uiText("Add separator")}</button>
      </div>
      <ol ref={list} aria-label={uiText("Pinned destinations")}>
       {order.map((id,i)=>{
        const {label,icon}=railItem(id)
        const Icon=pinIcon(id,icon)
        const show=!hidden.includes(id)
        const separator=isDivider(id)
        const onlyList=show&&['bots','sessions'].includes(id)&&!order.some(k=>k!==id&&(k==='bots'||k==='sessions')&&!hidden.includes(k))
        const available=railAvailable(id,host)
        const detail=!available?'Unavailable on this gateway':!show?'Hidden':''
        return <li key={id} tabIndex={0} draggable data-unavailable={!available||undefined} aria-label={label} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
         onDragStart={e=>{moving.current=id;e.dataTransfer.setData('text/plain',label);e.dataTransfer.effectAllowed='move'}}
         onDragEnd={()=>{moving.current=''}}
         onDragOver={e=>{if(moving.current){e.preventDefault();e.dataTransfer.dropEffect='move'}}}
         onDrop={e=>{if(moving.current){e.preventDefault();move(moving.current,i);moving.current=''}}}
         onKeyDown={e=>{
           if(e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){
            e.preventDefault();move(id,i+(e.key==='ArrowUp'?-1:1))
           }
         }}>
         <GripVertical size={15} className="muted"/>
         <Icon size={17}/>
         <span>{label}{detail&&<small>{detail}</small>}</span>
         <Button icon={ArrowUp} size={16} label={'Move '+label+' up'} disabled={!i} plain onClick={()=>move(id,i-1)}/>
         <Button icon={ArrowDown} size={16} label={'Move '+label+' down'} disabled={i===order.length-1} plain onClick={()=>move(id,i+1)}/>
         {!separator&&<Button icon={show?Eye:EyeOff} label={(show?'Hide ':'Show ')+label} disabled={onlyList} plain size={16} onClick={()=>change({order,hidden:show?[...hidden,id]:hidden.filter(k=>k!==id)},id)}/>}
         {id!=='bots'?<Button icon={X} size={16} label={'Remove '+label} disabled={onlyList} plain onClick={()=>change({order:order.filter(k=>k!==id),hidden},order[i+1]||order[i-1])}/>:<span aria-hidden="true"/>}
        </li>
       })}
      </ol>
      {!!prefs.unavailablePins?.length&&<p className="hint">{prefs.unavailablePins.length} unrecognized destinations remain in backups. They can’t open pages here.</p>}
      <span className="pin-announcement" role="status">{status}</span>
    </div>
 </Dialog>
}
