import { uiText } from '../shared/localization'
import {useEffect,useMemo,useRef,useState} from 'react'
import {ChevronDown,ChevronUp,History,MessageCircle,RefreshCw,Search,X} from 'lucide-react'
import type {Tile,VersionRequest,VersionResult} from '../shared/tiles'
import type {Attachment} from '../shared/types'
import {errorText} from '../shared/identity'
import {useHQ} from '../store'
import {Button,Select} from './ui'
import {staticPage} from './TilePreview'

export type PagePoint={version?:number;selector?:string;text?:string;position?:string}
type Props={source:string;file:Attachment;profile:string;pin?:Tile;enabled:boolean;versions:boolean;sourceId?:string
  dirty:boolean;busy:boolean;wait:(value:boolean)=>void
  point?:PagePoint;select:(point?:PagePoint)=>void;reload:()=>void}
const label=(el:Element)=>(el.getAttribute('aria-label')||el.getAttribute('alt')||
  (el as HTMLElement).innerText||el.textContent||'').trim().replace(/\s+/g,' ').slice(0,240)

function selector(element:Element){
  const names=[]
  for(let el:Element|null=element;el&&el.localName!=='body'&&names.length<12;el=el.parentElement){
    if(el.id&&el.id.length<=90&&/^[a-zA-Z][\w-]*$/.test(el.id)&&el.ownerDocument.querySelectorAll('#'+el.id).length===1){
      names.unshift('#'+el.id)
      break
    }
    const name=el.localName
    let n=1
    for(let sibling=el.previousElementSibling;sibling;sibling=sibling.previousElementSibling)if(sibling.localName===name)n++
    names.unshift(CSS.escape(name)+':nth-of-type('+n+')')
  }
  return names.join(' > ').slice(0,640)
}

export function GeneratedPage({source,file,profile,pin,enabled,versions,sourceId,select,point,reload,dirty,busy,wait}:Props){
  const frame=useRef<HTMLIFrameElement>(null)
  const [sourceView,view]=useState(false)
  const [comment,pick]=useState(false)
  const [showFind,find]=useState(false)
  const [query,search]=useState('')
  const [matches,match]=useState<Element[]>([])
  const [offset,advance]=useState(0)
  const [elements,collect]=useState<Element[]>([])
  const [selected,highlight]=useState<Element>()
  const [list,history]=useState<VersionResult>()
  const [earlier,show]=useState<{number:number;html:string;digest:string}>()
  const [error,fail]=useState('')
  const readOnly=useHQ(s=>s.host?.readOnly)
  const html=earlier?.html??source
  const safe=useMemo(()=>staticPage(html),[html])
  const ref={profile,id:pin?.id||file.path!,sourceId}
  const number=earlier?.number
  const commenting=useRef(comment)
  commenting.current=comment
  function choose(el?:Element,event?:MouseEvent){
    highlight(el)
    if(!el){select(number?{version:number}:undefined);return}
    const rect=el.getBoundingClientRect()
    const x=event?Math.round(100*(event.clientX-rect.left)/Math.max(1,rect.width)):50
    const y=event?Math.round(100*(event.clientY-rect.top)/Math.max(1,rect.height)):50
    select({version:number,selector:selector(el),text:label(el),
      position:event?x+'% across, '+y+'% down within this element':undefined})
    if(!event)el.scrollIntoView({block:'center'})
  }
  function ready(){
    const doc=frame.current?.contentDocument
    if(!doc)return
    doc.body.style.padding ||= '10px'
    const items=Array.from(doc.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,button,a,td,th,img,figcaption,blockquote,pre,code,span,svg,label,summary,article,section,div'))
      .slice(0,5000).filter(el=>el.getClientRects().length>0&&(!el.matches('div,section,article,span')||el.childElementCount===0))
    collect(items)
    doc.addEventListener('click',event=>{
      event.preventDefault()
      const el=event.target as Element|null
      if(!commenting.current||!el||el===doc.body||!doc.body.contains(el))return
      choose(el,event)
    },true)
  }
  useEffect(()=>{
    const doc=frame.current?.contentDocument
    if(doc?.body)doc.body.style.cursor=comment?'crosshair':'auto'
  },[comment,elements])
  useEffect(()=>{
    const target=(showFind?matches[offset]:selected) as HTMLElement|undefined
    if(!target?.style)return
    const {outline,outlineOffset}=target.style
    target.style.setProperty('outline','3px solid '+(showFind?'#bf8000':'#167ada'),'important')
    target.style.outlineOffset='-2px'
    if(showFind)target.scrollIntoView({block:'center'})
    return ()=>{target.style.outline=outline;target.style.outlineOffset=outlineOffset}
  },[matches,offset,showFind,selected])
  useEffect(()=>{
    const q=query.trim().toLocaleLowerCase()
    match(showFind&&q?elements.filter(el=>(el.textContent||'').toLocaleLowerCase().includes(q)):[])
    advance(0)
  },[query,showFind,elements])
  function reset(version?:number){
    pick(false);highlight(undefined);select(version?{version}:undefined);find(false);view(false);collect([])
  }
  async function request(req:VersionRequest){
    if(busy)return
    wait(true);fail('')
    try{
      const result=await window.hq.call(pin?'tileVersions':'pageVersions',req)
      if(result.cancelled)return
      if(req.action==='preview'&&result.html&&result.digest){
        show({number:req.number,html:result.html,digest:result.digest})
        reset(req.number)
      }else{
        if(req.action==='restore'){show(undefined);reset();reload()}
        history(result)
      }
    }catch(e){fail(errorText(e))}
    finally{wait(false)}
  }
  const next=(by:number)=>{if(matches.length)advance((offset+by+matches.length)%matches.length)}
  return <div className="generated-view">
    <div className="file-tools">
      <button className="secondary" onClick={()=>{view(!sourceView);find(false)}}>
        {sourceView?uiText("Preview"):uiText("Source")}</button>
      {enabled&&!sourceView&&<button className="secondary" aria-pressed={comment} onClick={()=>{
        if(comment)choose()
        pick(!comment);find(false)
      }}><MessageCircle size={14}/>{uiText("Comment")}</button>}
      {!sourceView&&<Button label={uiText("Find on page")} icon={Search} plain onClick={()=>find(!showFind)}/>}
      <Button label={uiText("Reload page")} plain icon={RefreshCw} disabled={busy||dirty} onClick={()=>{reset();show(undefined);history(undefined);reload()}}/>
      {versions&&<button className="secondary" aria-expanded={!!list} disabled={busy} onClick={()=>list?history(undefined):void request({...ref,action:'list'})}>
        <History size={14}/>{uiText("Versions")}</button>}
    </div>
    {list&&<div className="file-tools">
      <Select label={uiText("Page version")} value={number?String(number):''} disabled={busy||dirty}
        options={[['',uiText("Current page")],...list.versions.slice().reverse().map(v=>[String(v.number),'Version '+v.number+(v.what?' · '+v.what.slice(0,50):'')] as [string,string])]}
        change={value=>{if(!value){show(undefined);reset()}else void request({...ref,action:'preview',number:Number(value),expected:list.revision})}}/>
      {!readOnly&&earlier&&<button className="secondary" disabled={busy||dirty} onClick={()=>void request({...ref,action:'restore',expected:list.revision,number:earlier.number,digest:earlier.digest})}>{uiText("Restore version…")}</button>}
      {!readOnly&&!earlier&&list.changed&&<button className="secondary" disabled={busy} onClick={()=>void request({...ref,action:'save',expected:list.revision})}>{uiText("Save version…")}</button>}
      {!list.versions.length&&<span className="hint">{uiText("No saved versions")}</span>}
    </div>}
    {dirty&&list&&<p className="hint">{uiText("Add your question to the draft or clear it before changing versions.")}</p>}
    {error&&<span role="alert">{error}</span>}
    {showFind&&<div className="file-tools">
      <input className="field" autoFocus type="search" value={query} placeholder={uiText("Find on page")} aria-label={uiText("Find on page")} onChange={e=>search(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter')next(e.shiftKey?-1:1);if(e.key==='Escape'){e.preventDefault();e.stopPropagation();find(false)}}}/>
      <span role="status">{matches.length?offset+1:0} of {matches.length}</span>
      <Button label={uiText("Previous match")} icon={ChevronUp} plain onClick={()=>next(-1)}/>
      <Button label={uiText("Next match")} icon={ChevronDown} plain onClick={()=>next(1)}/>
      <Button label={uiText("Close find")} icon={X} plain onClick={()=>find(false)}/>
    </div>}
    {comment&&!sourceView&&<div className="file-tools">
      <Select label={uiText("Page element")} value={String(selected?elements.indexOf(selected):-1)}
        options={[['-1',uiText("Choose an element or click the page")],...elements.map((el,i)=>[String(i),el.localName+' · '+(label(el)||el.id||'Element '+(i+1)).slice(0,80)] as [string,string])]}
        change={value=>choose(elements[Number(value)])}/>
      {point?.selector&&<Button label={uiText("Clear selection")} icon={X} plain onClick={()=>choose()}/>}
    </div>}
    {number&&<strong>Viewing version {number}</strong>}
    {sourceView&&<pre>{html}</pre>}
    <iframe hidden={sourceView} key={number??'current'} srcDoc={safe.text} ref={frame} title={'Preview of '+file.name}
      sandbox="allow-same-origin" referrerPolicy="no-referrer" onLoad={ready}/>
    {point?.selector&&<p role="status">{uiText("Selected")} {point.text||point.selector}{point.position?' · '+point.position:''}</p>}
  </div>
}
