import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import {useEffect,useRef,useState} from 'react'
import {ExternalLink,Film} from 'lucide-react'
import {errorText} from '../shared/identity'
import type {Attachment,FilePreview} from '../shared/types'
import {modal} from '../store'
import {AudioPlayer} from './AudioPlayer'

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
  useEffect(()=>{
    setImage(frames.get(file))
    const listener=(event:Event)=>{if((event as CustomEvent).detail===file)setImage(frames.get(file))}
    document.addEventListener('hq-video-frame',listener)
    return ()=>document.removeEventListener('hq-video-frame',listener)
  },[file])
  // The surrounding attachment button opens MediaPlayer on explicit activation.
  return <span className="video-thumb">{image && image===frames.get(file)?<img alt="" src={image}/>:<Film size={21}/>}</span>
}

// One chat video plays at a time, and it stops when a full player starts.
let alone:WeakRef<HTMLVideoElement>|undefined
export function playAlone(video:HTMLVideoElement){
  const last=alone?.deref()
  if(last&&last!==video)last.pause()
  alone=new WeakRef(video)
}
// The full player picks up where the same video was playing in its reply.
const places=new WeakMap<Attachment,number>()
export function resumeVideo(file:Attachment,position:number){places.set(file,position)}
function resume(video:HTMLVideoElement,file:Attachment){
  const position=places.get(file)
  if(position===undefined)return
  places.delete(file)
  video.currentTime=position
  void video.play().catch(()=>{})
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
    {preview.type==='video'?<video {...shared} playsInline onLoadedMetadata={e=>resume(e.currentTarget,file)} onPlay={e=>playAlone(e.currentTarget)} onLoadedData={e=>frame(e.currentTarget,file)}/>:<AudioPlayer preview={preview} player={element=>{ref.current=element}}/>}
    {error?<p role="alert">{errorWords(error)}</p>:preview.ticket&&<button className="secondary" disabled={busy} onClick={()=>void detach()}>
      <ExternalLink size={15}/>{uiText("Open in separate window")}</button>}
  </div>
}
