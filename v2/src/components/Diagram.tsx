import { uiText } from '../shared/localization'
import {createContext,useContext,useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {Code2,Copy,Image as ImageIcon, Maximize2,Minus,Plus} from 'lucide-react'
import {canDraw,closedDiagramFence} from '../shared/diagram'
import { DiagramQueue } from './diagramQueue'
import { diagramTheme, observeTheme } from './diagramTheme'
import {toast} from '../store'
import {Button,copy,Dialog} from './ui'

export const DiagramMarkdown = createContext('')
const drawings = new DiagramQueue()

async function copyDiagram(image:HTMLImageElement){
  try{
    const canvas=document.createElement('canvas')
    await image.decode()
    const {naturalWidth:w,naturalHeight:h}=image
    if(!(w&&h))throw Error()
    const scale=Math.min(3,4800/Math.max(w,h))
    canvas.width=Math.max(1,Math.ceil(w*scale))
    canvas.height=Math.max(1,Math.ceil(h*scale))
    canvas.getContext('2d')!.drawImage(image,0,0,canvas.width,canvas.height)
    const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(),'image/png'))
    await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
    toast('Image copied')
  }catch{toast('Could not copy the diagram. You can still copy its source.')}
}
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
  const heading=text.split('\n').find(l=>l.trim()&&!l.trim().startsWith('%%'))?.trim().split(/\s/)[0] || 'Mermaid'
  return <div ref={area} className="chat-diagram" aria-busy={entry?.id!==id}>
    <div className="rich-toolbar"><span>{heading}</span>
      <Button size={16} plain icon={Code2} label={code?'Show diagram':'Show source'} aria-pressed={code} onClick={()=>toggle(!code)}/>
      <Button size={16} plain icon={Copy} label={uiText("Copy diagram source")} onClick={()=>void copy(text)}/>
      <Button size={16} plain icon={ImageIcon} label={uiText("Copy diagram image")} onClick={copyImage}/>
      <Button size={16} plain icon={Maximize2} label={uiText("Expand diagram")} onClick={()=>{scale(1);expand(true)}}/>
    </div>
    <button className="diagram-picture" hidden={code} onClick={()=>{scale(1);expand(true)}} aria-label={uiText("View diagram")}>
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
      </div>
      <div className="diagram-content" tabIndex={0} role="region" aria-label={uiText("Diagram detail")}>
        <img src={image} style={{width:(100*zoom)+'%'}} alt={heading+' diagram'}/>
      </div>
    </Dialog>}
  </div>
}
