import {useEffect,useRef,useState} from 'react'
import {ExternalLink,Film} from 'lucide-react'
import {errorText} from '../shared/identity'
import type {Attachment,FilePreview} from '../shared/types'
import {modal} from '../store'

export function releasePreview(preview?:FilePreview) {
  if(preview?.sourceId)void window.hq.call('fileRelease',{token:preview.sourceId}).catch(()=>{})
  if(preview?.ticket)void window.hq.call('mediaClose',{ticket:preview.ticket}).catch(()=>{})
}

// Never prefetch bytes from an arbitrary path in model output. The main
// process verifies the file picker grant. A clicked attachment can also
// supply a frame to its own chip for the lifetime of this conversation.
const frames=new WeakMap<Attachment,string>()
function frame(video:HTMLVideoElement,file:Attachment) {
  if(!video.videoWidth||!video.videoHeight)return
  try{
    const canvas=document.createElement('canvas')
    canvas.width=112
    canvas.height=72
    const scale=Math.max(112/video.videoWidth,72/video.videoHeight)
    const w=video.videoWidth*scale,h=video.videoHeight*scale
    canvas.getContext('2d')!.drawImage(video,(112-w)/2,(72-h)/2,w,h)
    const snapshot=canvas.toDataURL('image/jpeg',.84)
    frames.set(file,snapshot)
    document.dispatchEvent(new CustomEvent('hq-video-frame',{detail:file}))
  }catch{ /* The play icon stays available when a codec cannot yield a frame. */ }
}
export function VideoThumb({file}:{file:Attachment}){
  const [image,setImage]=useState(()=>frames.get(file))
  const marker=useRef<HTMLSpanElement>(null)
  useEffect(()=>{
    setImage(frames.get(file))
    const path=file.path
    if(!marker.current||!path||file.cached||file.missing||file.roomFile||frames.has(file))return
    let done=false,clip:HTMLVideoElement|undefined,source:FilePreview|undefined
    function clear(){
      if(clip){clip.onloadeddata=null;clip.onerror=null;clip.removeAttribute('src');clip.load();clip=undefined}
      releasePreview(source)
      source=undefined
    }
    const listener=(event:Event)=>{if((event as CustomEvent).detail===file)setImage(frames.get(file))}
    document.addEventListener('hq-video-frame',listener)
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(e=>e.isIntersecting))return
      observer.disconnect()
      void window.hq.call('mediaThumb',{id:file.id,path}).then(data=>{
        if(done||!data?.data){releasePreview(data);return}
        source=data
        clip=document.createElement('video')
        clip.muted=true
        clip.crossOrigin='anonymous'
        clip.onloadeddata=()=>{if(clip)frame(clip,file);clear()}
        clip.onerror=clear
        clip.src=data.data
      }).catch(()=>{})
    })
    observer.observe(marker.current)
    return ()=>{done=true;observer.disconnect();document.removeEventListener('hq-video-frame',listener);clear()}
  },[file])
  return <span ref={marker} className="video-thumb">{image?<img alt="" src={image}/>:<Film size={21}/>}</span>
}

export function MediaPlayer({file,preview,onDetach}:{file:Attachment;preview:FilePreview;onDetach?:()=>void}){
  const ref=useRef<HTMLMediaElement|null>(null)
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  async function detach(){
    const player=ref.current,ticket=preview.ticket
    if(!player||!ticket||busy)return
    wait(true)
    const playing=!player.paused
    player.pause()
    try{
      await window.hq.call('mediaWindow',{ticket,position:player.currentTime,playing,volume:player.volume,muted:player.muted,speed:player.playbackRate})
      if(ref.current===player){
        if(onDetach)onDetach()
        else modal()
      }
    }catch(e){
      if(playing&&ref.current===player)void player.play().catch(()=>{})
      fail(errorText(e))
    }finally{wait(false)}
  }
  const shared={controls:true,crossOrigin:preview.ticket?'anonymous' as const:undefined,src:preview.data,ref:(element:HTMLMediaElement|null)=>{ref.current=element},
    onError:()=>fail('This recording could not be played. Check the file or try a different format.')}
  return <div className="recording-preview">
    {preview.type==='video'?<video {...shared} playsInline onLoadedData={e=>frame(e.currentTarget,file)}/>:<audio {...shared}/>}
    {error?<p role="alert">{error}</p>:preview.ticket&&<button className="secondary" disabled={busy} onClick={()=>void detach()}>
      <ExternalLink size={15}/>Open in separate window</button>}
  </div>
}
