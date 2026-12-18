import {useEffect,useRef,useState,type ReactNode} from 'react'
import {Section} from '../ui'
import './gatewayUsage.css'

export const amount=(n?:number)=>n===undefined?'—':n.toLocaleString()
export const units=(n:number|undefined,name:string,format=amount)=>format(n)+' '+name+(n===1?'':'s')
export const compact=(n?:number)=>n===undefined?'—':n<10000?amount(n):
  n.toLocaleString(undefined,{notation:'compact',maximumFractionDigits:1})
export const money=(n?:number)=>n===undefined?'—':n.toLocaleString(undefined,{
  style:'currency',currency:'USD',maximumFractionDigits:n>0 && n<0.01?4:2,
})
export function date(day:string,full=false) {
  return new Date(day+'T00:00:00Z').toLocaleDateString(undefined,{
    timeZone:'UTC',month:'short',day:'numeric',...(full?{year:'numeric'}:{}),
  })
}

export type ColumnPoint={key:string;label:string;description:string;parts:(number|undefined)[]}
export function UsageChart({points,name,legend,action}:{
  points:ColumnPoint[]
  name:string
  legend?:string[]
  action?:(key:string)=>ReactNode
}) {
  const [key,inspect]=useState('')
  const track=useRef<HTMLDivElement>(null)
  const index=points.findIndex(d=>d.key===key)
  const selected=index<0?points.length-1:index
  const focus=points[selected]
  const max=Math.max(0,...points.map(d=>d.parts.reduce<number>((s,n)=>s+(n??0),0)))||1
  useEffect(()=>{
    const graph=track.current
    if(!graph||!points.length)return
    const host=graph.parentElement!
    const position=(selected+0.5)*graph.clientWidth/points.length
    if(position<host.scrollLeft || position>host.scrollLeft+host.clientWidth)
      host.scrollLeft=position-host.clientWidth/2
  },[selected,points.length])
  if(!focus)return null
  function move(n:number) {
    inspect(points[Math.max(0,Math.min(points.length-1,n))].key)
  }
  function point(e:React.PointerEvent<HTMLDivElement>) {
    const {left,width}=e.currentTarget.getBoundingClientRect()
    if(width)move(Math.floor((e.clientX-left)*points.length/width))
  }
  return <div className="usage-chart">
      <strong>{focus.description}</strong>
      {legend && <div className="usage-legend">
        {legend.map((label,index)=><span key={label} data-part={index}>{label} {amount(focus.parts[index])}</span>)}
      </div>}
      <div className="gateway-timeline">
        <div role="slider" aria-label={name} tabIndex={0}
          aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={selected+1} aria-valuetext={focus.description}
          className="usage-columns" ref={track} style={{minWidth:points.length*3,columnGap:points.length>120?1:undefined}}
          onPointerDown={point} onPointerMove={e=>{if(e.pointerType==='mouse')point(e)}}
          onKeyDown={e=>{
            const steps:Record<string,number>={ArrowLeft:-1,ArrowRight:1,ArrowDown:-1,ArrowUp:1,
              Home:-points.length,End:points.length,PageUp:7,PageDown:-7}
            if(!Object.hasOwn(steps,e.key))return
            e.preventDefault()
            move(selected+steps[e.key])
          }}>
          {points.map((r,i)=><div key={r.key} aria-hidden="true" data-selected={i===selected}>
            {r.parts.map((value,j)=>value?<i key={j} data-part={j} style={{height:value*100/max+'%'}}/>:null).reverse()}
          </div>)}
        </div>
        <div className="usage-range" style={{minWidth:points.length*3}}><span>{points[0].label}</span>
          {points.length>1&&<span>{points[points.length-1].label}</span>}</div>
      </div>
      {action?.(focus.key)}
    </div>
}

export function Breakdown({title,items,currency=false}:{title:string;items:{name:string;detail?:string;value?:number;unit:string}[];currency?:boolean}) {
  if (!items.length)return null
  const total=items.reduce((sum,i)=>sum+(i.value??0),0)
  const peak=Math.max(0,...items.map(i=>i.value??0))||1
  return <Section title={title}>
    {items.map((item,index)=><div className="usage-category" key={index}>
      <div><span>{item.name}</span><span title={amount(item.value)}>{currency?money(item.value):units(item.value,item.unit.replace(/s$/,''),compact)}</span></div>
      <div className="usage-track" aria-hidden="true"><i style={{width:(item.value??0)*100/peak+'%'}}/></div>
      <small>{[item.detail,total>0 && item.value!=null?(item.value/total).toLocaleString(undefined,
        {style:'percent',maximumFractionDigits:1})+' of listed '+(currency?'cost':item.unit):''].filter(Boolean).join(' · ')}</small>
    </div>)}
  </Section>
}
