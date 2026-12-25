import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react'
import {Copy,Download,Pencil,Redo2,Share,Trash2,Undo2,X,ZoomIn,ZoomOut} from 'lucide-react'
import {ink,tools,coordinate,revise,photoPrompt,photoSize,type PhotoEdits,type Ink,type Mark,type Point,type Tool} from '../shared/photoMarkup'
import {errorText} from '../shared/identity'
import {Button,Menu,Select,type MenuPoint} from './ui'
import {copyImage} from '../copyImage'
import {useHQ} from '../store'

function draw(canvas:HTMLCanvasElement,marks:Mark[]){
  const c=canvas.getContext('2d')
  if(!c)return
  const {width:w,height:h}=canvas,side=Math.min(w,h)
  c.clearRect(0,0,w,h)
  let number=0
  for(const mark of marks){
    const {tool,points,color}=mark
    if(!points.length)continue
    const x=points[0].x*w,y=points[0].y*h,u=points.at(-1)!.x*w,v=points.at(-1)!.y*h
    c.save()
    c.strokeStyle=c.fillStyle=ink[color]
    c.lineWidth=Math.max(1,side*(tool==='Highlighter'?.036:tool==='Arrow'||tool==='Box'?.011:.01))
    c.lineCap='round'
    c.lineJoin='round'
    c.beginPath()
    if(tool==='Pin note'){
      const r=Math.max(2,side*.039)
      c.arc(x,y,r,0,2*Math.PI)
      c.fill()
      c.strokeStyle='#fff'
      c.lineWidth=Math.max(1,r*.095)
      c.stroke()
      c.fillStyle=color==='White'||color==='Yellow'?'#14141a':'#fff'
      c.font='bold '+r*1.05+'px system-ui'
      c.textAlign='center'
      c.textBaseline='middle'
      c.fillText(String(++number),x,y,r*1.7)
    }else if(tool==='Box'){
      c.strokeRect(x,y,u-x,v-y)
    }else if(tool==='Arrow'){
      const a=Math.atan2(v-y,u-x),d=Math.min(Math.hypot(v-y,u-x)*.5,side*.064)
      c.moveTo(x,y);c.lineTo(u,v)
      for(const delta of [-.5,.5]){c.moveTo(u,v);c.lineTo(u-d*Math.cos(a+delta),v-d*Math.sin(a+delta))}
      c.stroke()
    }else {
      if(tool==='Highlighter')c.globalAlpha=.4
      if(points.length===1){c.arc(x,y,c.lineWidth/2,0,2*Math.PI);c.fill()}
      else{
        c.moveTo(x,y)
        for(const p of points.slice(1))c.lineTo(p.x*w,p.y*h)
        c.stroke()
      }
    }
    c.restore()
  }
}

type Props={source:string;name:string;edits:PhotoEdits;update:(v:PhotoEdits)=>void
  attach?:(name:string,data:ArrayBuffer,note:string)=>Promise<void>
  /** The photo waits in the draft, so the marked one takes its place. */
  replaces?:boolean}
export function PhotoMarkup({source,name,edits,update,attach,replaces}:Props){
  const photo=useRef<HTMLImageElement>(null)
  const paper=useRef<HTMLCanvasElement>(null)
  const area=useRef<HTMLDivElement>(null)
  const {marks}=edits
  const [menu,context]=useState<MenuPoint>()
  const copyPhoto=()=>{if(photo.current)void copyImage(photo.current,marks.length?paper.current:undefined)}
  const current=useRef<Mark|undefined>(undefined)
  const [dimensions,size]=useState<{width:number;height:number}>()
  const [fit,resize]=useState(0)
  const [zoom,scale]=useState(1)
  const [markup,edit]=useState(!!edits.marks.length||!!edits.note)
  const [tool,choose]=useState<Tool>('Pen')
  const [color,tint]=useState<Ink>('Red')
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const [status,report]=useState('')
  const [cursor,move]=useState<Point>()
  const apple=useHQ(s=>s.host?.platform==='darwin')
  const pins=marks.filter(m=>m.tool==='Pin note')
  const focusPin=useRef<number|undefined>(undefined)
  useLayoutEffect(()=>{
    const index=focusPin.current
    focusPin.current=undefined
    if(index!==undefined&&document.activeElement===paper.current)
      area.current?.parentElement?.querySelectorAll<HTMLInputElement>('.photo-pin input')[index]?.focus()
  },[marks])
  function change(next:Mark[]|'undo'|'redo'){
    current.current=undefined
    report('')
    update(revise(edits,next))
  }
  useLayoutEffect(()=>{
    const target=area.current
    if(!target||!dimensions)return
    const calculate=()=>resize(Math.min(target.clientWidth,target.clientHeight*dimensions.width/dimensions.height))
    const observer=new ResizeObserver(calculate)
    calculate()
    observer.observe(target)
    return ()=>observer.disconnect()
  },[dimensions])
  useLayoutEffect(()=>{if(paper.current)draw(paper.current,marks)},[marks,dimensions])
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(!markup||!(e.metaKey||e.ctrlKey)||e.key.toLowerCase()!=='z'||(e.target as HTMLElement)?.matches('input,textarea'))return
      e.preventDefault()
      change(e.shiftKey?'redo':'undo')
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  const at=(e:PointerEvent<HTMLCanvasElement>)=>{
    const b=e.currentTarget.getBoundingClientRect()
    return coordinate((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height)
  }
  function start(p:Point){
    current.current={tool,color,points:[p]}
    draw(paper.current!,[...marks,current.current])
  }
  function extend(p:Point){
    const mark=current.current
    if(!mark||mark.tool==='Pin note')return
    if(mark.tool==='Arrow'||mark.tool==='Box')mark.points=[mark.points[0],p]
    else if(mark.points.length<24000)mark.points.push(p)
    draw(paper.current!,[...marks,mark])
  }
  function finish(p:Point){
    const mark=current.current
    if(!mark)return
    extend(p)
    if(mark.tool==='Pin note')focusPin.current=pins.length
    change([...marks,mark])
  }
  async function exportCopy(to:'save'|'share'|'attach'){
    const image=photo.current,overlay=paper.current
    if(busy||!image||!overlay||!dimensions)return
    wait(true)
    fail('')
    report('')
    try{
      const canvas=document.createElement('canvas')
      Object.assign(canvas,dimensions)
      const c=canvas.getContext('2d')
      if(!c)throw Error('The photo is too large to edit.')
      c.drawImage(image,0,0,canvas.width,canvas.height)
      c.drawImage(overlay,0,0)
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'))
      if(!blob||blob.size>25*1024*1024)throw Error('The exported image exceeds 25 MB.')
      const filename=name.replace(/\.[^.]+$/,'').slice(0,100)+(marks.length?'-marked':'-copy')+'.png'
      const data=await blob.arrayBuffer()
      if(!photo.current)return
      if(to==='attach')await attach?.(filename,data,photoPrompt(edits))
      else if(await window.hq.call('savePhoto',{name:filename,data,share:to==='share'})&&to==='save')report('Saved a copy.')
    }catch(e){fail(errorText(e))}finally{wait(false)}
  }
  return <div className="photo-workbench">
    <div className="file-tools">
      <Button icon={ZoomOut} disabled={zoom<=.5} plain label={uiText("Zoom out")} onClick={()=>scale(Math.max(.5,zoom-.5))}/>
      <button className="secondary" title={uiText("Fit to window")} aria-label={uiText("Fit to window")} onClick={()=>scale(1)}>{zoom===1?uiText("Fit"):Math.round(zoom*100)+'%'}</button>
      <Button icon={ZoomIn} plain disabled={zoom>=6} label={uiText("Zoom in")} onClick={()=>scale(Math.min(6,zoom+.5))}/>
      <button className="secondary" aria-pressed={markup} onClick={()=>edit(!markup)}><Pencil size={14}/>{uiText("Markup")}</button>
      <Button plain icon={Copy} label={uiText("Copy image")} disabled={!dimensions} onClick={copyPhoto}/>
      <Button plain icon={Download} label={uiText("Save photo as PNG")} disabled={busy||!dimensions} onClick={()=>void exportCopy('save')}/>
      {apple&&<Button plain icon={Share} label={uiText("Share photo")} disabled={busy||!dimensions} onClick={()=>void exportCopy('share')}/>}
    </div>
    {markup&&<div className="file-tools">
      <Select label={uiText("Markup tool")} options={[...tools]} value={tool} change={value=>choose(value as Tool)}/>
      <Select label={uiText("Ink color")} options={Object.keys(ink)} value={color} change={value=>tint(value as Ink)}/>
      <Button plain label={uiText("Undo mark")} icon={Undo2} disabled={!edits.before.length} onClick={()=>change('undo')}/>
      <Button plain label={uiText("Redo mark")} icon={Redo2} disabled={!edits.after.length} onClick={()=>change('redo')}/>
      <Button plain label={uiText("Clear markup")} icon={Trash2} disabled={!marks.length} onClick={()=>change([])}/>
    </div>}
    <div className="photo-stage" ref={area} onContextMenu={e=>{
      e.preventDefault()
      if(dimensions)context({x:e.clientX,y:e.clientY})
    }}>
      <div className="photo-paper" style={{width:fit?fit*zoom:undefined}}>
        <img alt={name} ref={photo} src={source} draggable={false} onError={()=>fail('This photo could not be decoded.')}
          onLoad={e=>size(photoSize(e.currentTarget.naturalWidth,e.currentTarget.naturalHeight))}/>
        {dimensions&&<canvas ref={paper} {...dimensions} data-edit={markup} aria-label={uiText("Draw on photo")}
          aria-description={uiText("Move with the arrow keys. Press Space to start or finish a mark.")} tabIndex={markup?0:-1}
          onPointerDown={e=>{
            if(!markup||e.button!==0||!e.isPrimary)return
            e.preventDefault()
            e.currentTarget.focus({preventScroll:true})
            move(undefined)
            e.currentTarget.setPointerCapture(e.pointerId)
            start(at(e))
          }}
          onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))extend(at(e))}}
          onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))finish(at(e))}}
          onPointerCancel={()=>{current.current=undefined;draw(paper.current!,marks)}}
          onFocus={()=>move({x:.5,y:.5})} onBlur={()=>{move(undefined);current.current=undefined;draw(paper.current!,marks)}}
          onKeyDown={e=>{
            if(!cursor)return
            const delta=e.shiftKey?.1:.015
            const p=coordinate(cursor.x+({ArrowLeft:-delta,ArrowRight:delta}[e.key]??0),cursor.y+({ArrowUp:-delta,ArrowDown:delta}[e.key]??0))
            if(e.key.startsWith('Arrow')){move(p);extend(p)}
            else if(e.key===' '||e.key==='Enter'){if(!current.current)start(p);else finish(p);if(tool==='Pin note')finish(p)}
            else return
            e.preventDefault();e.stopPropagation()
          }}
        />}
        {cursor&&<i className="pen-cursor" style={{left:cursor.x*100+'%',top:cursor.y*100+'%',background:ink[color]}}/>}
      </div>
    </div>
    {markup&&<>
      {pins.map((pin,i)=><div className="photo-pin" key={i}>
        <label>{i+1}.<input className="field" maxLength={500} aria-label={'Pin '+(i+1)+' note'} placeholder={uiText("What should change here?")}
          value={pin.note??''} onChange={e=>change(marks.map(m=>m===pin?{...m,note:e.target.value}:m))}/></label>
        <Button plain label={'Remove pin '+(i+1)} icon={X} onClick={()=>change(marks.filter(m=>m!==pin))}/>
      </div>)}
      {attach&&<div className="file-tools">
        <input className="field" aria-label={uiText("Photo edit note")} maxLength={2000} placeholder={uiText("Add an edit note")} value={edits.note}
          onChange={e=>update({...edits,note:e.target.value})}/>
        <button className="primary" disabled={busy||!dimensions||!marks.length&&!edits.note.trim()} onClick={()=>void exportCopy('attach')}>{replaces?uiText("Apply Markup"):uiText("Add copy to draft")}</button>
      </div>}
    </>}
    {menu&&<Menu at={menu} close={()=>context(undefined)} items={[
      {label:uiText("Copy image"),icon:Copy,action:copyPhoto},
      {label:uiText("Save photo as PNG"),icon:Download,disabled:busy,action:()=>void exportCopy('save')},
      ...(apple?[{label:uiText("Share photo"),icon:Share,disabled:busy,action:()=>void exportCopy('share')}]:[]),
    ]}/>}
    {error&&<p role="alert">{errorWords(error)}</p>}{status&&<p role="status">{status}</p>}
  </div>
}
