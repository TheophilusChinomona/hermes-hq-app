import {useEffect,useRef,useState} from 'react'
import {Globe} from 'lucide-react'
import {browserURL,previewURL,type LinkPreview} from '../shared/browser'
import {openWebLink,useHQ} from '../store'

export function LinkChip({href}:{href:string}){
  const enabled=useHQ(s=>s.prefs.linkPreviews)
  const link=useRef<HTMLButtonElement>(null)
  const [value,update]=useState<{href:string;preview:LinkPreview}>()
  const safe=browserURL(href)
  useEffect(()=>{
    const element=link.current
    if(!element||!safe||!enabled||!previewURL(safe))return
    let live=true
    const observer=new IntersectionObserver(entries=>{
      if(!live||!entries.some(e=>e.isIntersecting))return
      observer.disconnect()
      void window.hq.call('linkPreview',{url:safe}).then(preview=>{
        if(live)update({href,preview})
      }).catch(()=>{})
    })
    observer.observe(element)
    return ()=>{live=false;observer.disconnect()}
  },[href,enabled,safe])
  if(!safe||!enabled)return null
  const url=new URL(safe)
  const preview=value?.href===href?value.preview:undefined
  return <button className="link-chip" data-link={safe} ref={link} title={safe} onClick={()=>openWebLink(safe)}>
    {preview?.icon?<img width={18} height={18} src={preview.icon} onError={()=>update({href,preview:{title:preview.title}})} alt=""/>:<Globe size={18} aria-hidden="true"/>}
    <span><strong>{preview?.title||url.host}</strong><small>{preview?.title?url.host:url.host+url.pathname}</small></span>
  </button>
}
