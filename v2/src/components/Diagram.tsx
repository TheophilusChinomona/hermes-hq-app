import {useEffect,useRef,useState,type ReactNode} from 'react'
import {Code2,Copy,Image as ImageIcon, Maximize2,Minus,Plus} from 'lucide-react'
import {canDraw,type DiagramColors} from '../shared/diagram'
import {toast} from '../store'
import {Button,copy,Dialog} from './ui'

const rendered=new Map<string,string>()
function currentColors():DiagramColors{
  const style=getComputedStyle(document.documentElement)
  const ctx=document.createElement('canvas').getContext('2d')!
  function read(name:string){
    ctx.fillStyle='#777'
    ctx.fillStyle=style.getPropertyValue(name).trim()
    return ctx.fillStyle
  }
  return {bg:read('--surface'),fg:read('--text'),line:read('--muted'),accent:read('--blue')}
}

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
export function Diagram({text,source}:{text:string;source:ReactNode}){
  const [colors,setColors]=useState(()=>currentColors())
  const [entry,show]=useState<{id:string;url:string;text:string}>()
  const [zoom,scale]=useState(1)
  const [full,expand]=useState(false)
  const [code,toggle]=useState(false)
  const figure=useRef<HTMLImageElement>(null)
  const id=JSON.stringify([text,colors])
  useEffect(()=>{
    const observer=new MutationObserver(()=>{
      const next=currentColors()
      setColors(c=>JSON.stringify(c)===JSON.stringify(next)?c:next)
    })
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','style']})
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if(!canDraw(text))return
    let live=true
    const cached=rendered.get(id)
    if(cached){show({id,url:cached,text});return}
    let worker:Worker|undefined
    const done=(svg:string)=>{
      if(!live)return
      live=false
      clearTimeout(timer)
      worker?.terminate()
      const url=svg?'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg):''
      if(url){
        if(rendered.size>=20)rendered.delete(rendered.keys().next().value!)
        rendered.set(id,url)
      }
      show({id,url,text})
    }
    const timer=setTimeout(()=>done(''),10000)
    const start=setTimeout(()=>{
      try{
        worker=new Worker(new URL('./diagram.worker.ts',import.meta.url),{type:'module'})
        worker.onmessage=e=>done(e.data)
        worker.onerror=e=>{e.preventDefault();done('')}
        worker.postMessage({source:text,colors})
      }catch{done('')}
    },140)
    return ()=>{live=false;clearTimeout(timer);clearTimeout(start);worker?.terminate()}
  },[text,colors,id])
  const image=entry?.text===text?entry.url:undefined
  if(!image)return <>{source}</>
  const copyImage=()=>{if(figure.current)void copyDiagram(figure.current)}
  const heading=text.split('\n').find(l=>l.trim()&&!l.trim().startsWith('%%'))?.trim().split(/\s/)[0] || 'Mermaid'
  return <div className="chat-diagram" aria-busy={entry?.id!==id}>
    <div className="rich-toolbar"><span>{heading}</span>
      <Button size={16} plain icon={Code2} label={code?'Show diagram':'Show source'} aria-pressed={code} onClick={()=>toggle(!code)}/>
      <Button size={16} plain icon={Copy} label="Copy diagram source" onClick={()=>void copy(text)}/>
      <Button size={16} plain icon={ImageIcon} label="Copy diagram image" onClick={copyImage}/>
      <Button size={16} plain icon={Maximize2} label="Expand diagram" onClick={()=>{scale(1);expand(true)}}/>
    </div>
    <button className="diagram-picture" hidden={code} onClick={()=>{scale(1);expand(true)}} aria-label="View diagram">
      <img ref={figure} src={image} alt={heading+' diagram'} onError={()=>{rendered.delete(id);show({id,url:'',text})}}/>
    </button>
    {code&&source}
    {full&&<Dialog label="Diagram" className="diagram-sheet" onClose={()=>expand(false)} header>
      <div className="rich-toolbar">
        <Button plain label="Zoom out" icon={Minus} disabled={zoom<=0.5} onClick={()=>scale(zoom-0.25)}/>
        <button className="secondary" onClick={()=>scale(1)} aria-label="Reset zoom">{Math.round(zoom*100)}%</button>
        <Button plain label="Zoom in" icon={Plus} disabled={zoom>=4} onClick={()=>scale(zoom+0.25)}/>
        <button className="secondary" onClick={copyImage}>Copy image</button>
        <button className="secondary" onClick={()=>void copy(text)}>Copy source</button>
      </div>
      <div className="diagram-content" tabIndex={0} role="region" aria-label="Diagram detail">
        <img src={image} style={{width:(100*zoom)+'%'}} alt={heading+' diagram'}/>
      </div>
    </Dialog>}
  </div>
}
