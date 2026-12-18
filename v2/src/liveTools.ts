import { useLayoutEffect, useRef } from 'react'

export type LiveTool = 'microphone'|'voice'|'screen'|'note'|'browser'
/** Keep the cancellation callback in the owning window, next to the actual
 * capture or view. Only tool names cross the process boundary. */
export function useLiveTool(tool:LiveTool,active:boolean,release:()=>void){
  const onRelease=useRef(release)
  onRelease.current=release
  useLayoutEffect(()=>{
    if(!active)return
    const token=crypto.randomUUID()
    const stop=window.hq.listen(event=>{
      if(event.kind==='releaseTools')onRelease.current()
    })
    void window.hq.call('liveTool',{tool,token,active:true}).catch(()=>onRelease.current())
    return ()=>{
      stop()
      void window.hq.call('liveTool',{tool,token,active:false}).catch(()=>{})
    }
  },[active,tool])
}
