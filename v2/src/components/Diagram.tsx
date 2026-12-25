import { uiText } from '../shared/localization'
import {createContext,useContext,useEffect,useRef,useState,useSyncExternalStore,type MouseEvent,type ReactNode} from 'react'
import {Code2,Copy,Download,Image as ImageIcon, Maximize2,Minus,Plus,Share} from 'lucide-react'
import { copyDiagram, saveDiagram } from '../diagramImage'
import {canDraw,closedDiagramFence} from '../shared/diagram'
import { DiagramQueue } from './diagramQueue'
import { diagramTheme, observeTheme } from './diagramTheme'
import {useHQ} from '../store'
import {Button,copy,Dialog,keyboardContext,Menu,menuGroups,type MenuPoint} from './ui'

export const DiagramMarkdown = createContext('')
const drawings = new DiagramQueue()

export function Diagram({text,source,start,end}:{text:string;source:ReactNode;start?:number;end?:number}){
  const markdown=useContext(DiagramMarkdown)
  if(!canDraw(text)||!closedDiagramFence(markdown,start,end))return <>{source}</>
  return <Drawing text={text} source={source}/>
}

function Drawing({text,source}:{text:string;source:ReactNode}){
  const colors=useSyncExternalStore(observeTheme,diagramTheme)
  const area=useRef<HTMLDivElement>(null)
  const [visible,view]=useState(false)
  const [entry,show]=useState<{id:string;url:string;text:string}>()
  const [zoom,scale]=useState(1)
  const [full,expand]=useState(false)
  const [code,toggle]=useState(false)
  const [menu,context]=useState<MenuPoint&{from:HTMLElement}>()
  const [busy,wait]=useState(false)
  const mac=useHQ(s=>s.host?.platform==='darwin')
  const figure=useRef<HTMLImageElement>(null)
  const id=JSON.stringify([text,colors])
  useEffect(()=>{
    const observer=new IntersectionObserver(([row])=>view(row.isIntersecting))
    observer.observe(area.current!)
    return ()=>observer.disconnect()
  },[])
  const inView=visible||full
  useEffect(()=>{
    if(!colors||!inView)return
    return drawings.request(id,text,colors,url=>show({id,url,text}))
  },[text,colors,id,inView])
  const image=entry?.text===text?entry.url:undefined
  if(!image)return <div ref={area}>{source}</div>
  const copyImage=()=>{if(figure.current)void copyDiagram(figure.current)}
  const exportImage=(share:boolean)=>{
    if(!figure.current||busy)return
    wait(true)
    void saveDiagram(figure.current,share).finally(()=>wait(false))
  }
  const expandDiagram=()=>{scale(1);expand(true)}
  const showMenu=(e:MouseEvent<HTMLElement>)=>{
    e.preventDefault()
    e.stopPropagation()
    context({from:e.currentTarget,x:e.clientX,y:e.clientY})
  }
  const heading=text.split('\n').find(l=>l.trim()&&!l.trim().startsWith('%%'))?.trim().split(/\s/)[0] || 'Mermaid'
  return <div ref={area} className="chat-diagram" aria-busy={entry?.id!==id}>
    <div className="rich-toolbar"><span>{heading}</span>
      <Button size={16} plain icon={Code2} label={code?'Show diagram':'Show source'} aria-pressed={code} onClick={()=>toggle(!code)}/>
      <Button size={16} plain icon={Copy} label={uiText("Copy diagram source")} onClick={()=>void copy(text)}/>
      <Button size={16} plain icon={ImageIcon} label={uiText("Copy diagram image")} onClick={copyImage}/>
      <Button size={16} plain icon={Maximize2} label={uiText("Expand diagram")} onClick={expandDiagram}/>
    </div>
    <button className="diagram-picture" hidden={code} onClick={expandDiagram} onPointerDown={()=>context(undefined)} onContextMenu={showMenu} onKeyDown={keyboardContext} aria-label={uiText("View diagram")}>
      <img ref={figure} src={image} alt={heading+' diagram'} onError={()=>{drawings.invalidate(entry!.id);show({id,url:'',text})}}/>
    </button>
    {code&&source}
    {full&&<Dialog label={uiText("Diagram")} className="diagram-sheet" onClose={()=>expand(false)} header>
      <div className="rich-toolbar">
        <Button plain label={uiText("Zoom out")} icon={Minus} disabled={zoom<=0.5} onClick={()=>scale(zoom-0.25)}/>
        <button className="secondary" onClick={()=>scale(1)} aria-label={uiText("Reset zoom")}>{Math.round(zoom*100)}%</button>
        <Button plain label={uiText("Zoom in")} icon={Plus} disabled={zoom>=4} onClick={()=>scale(zoom+0.25)}/>
        <button className="secondary" onClick={copyImage}>{uiText("Copy image")}</button>
        <button className="secondary" onClick={()=>void copy(text)}>{uiText("Copy source")}</button>
        <Button plain label={uiText("Save diagram as PNG")} icon={Download} disabled={busy} onClick={()=>exportImage(false)}/>
        {mac&&<Button plain label={uiText("Share diagram")} icon={Share} disabled={busy} onClick={()=>exportImage(true)}/>}
      </div>
      <div className="diagram-content" tabIndex={0} role="region" aria-label={uiText("Diagram detail")}
        onPointerDown={()=>context(undefined)} onContextMenu={showMenu} onKeyDown={keyboardContext}>
        <img src={image} style={{width:(100*zoom)+'%'}} alt={heading+' diagram'}/>
      </div>
    </Dialog>}
    {menu&&<Menu at={menu} trigger={menu.from} close={()=>context(undefined)} items={menuGroups(
      full?[]:[{label:uiText("Expand diagram"),icon:Maximize2,action:expandDiagram}],
      [{label:uiText("Copy Image"),icon:ImageIcon,action:copyImage},
        {label:uiText("Copy Mermaid Source"),icon:Code2,action:()=>void copy(text)}],
      [{label:uiText("Save PNG…"),icon:Download,disabled:busy,action:()=>exportImage(false)},
        ...(mac?[{label:uiText("Share PNG…"),icon:Share,disabled:busy,action:()=>exportImage(true)}]:[])],
    )}/>}
  </div>
}
