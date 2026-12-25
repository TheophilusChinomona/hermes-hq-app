import type {AdvancedPreferences} from './sync'
import type {Thread} from './types'

export type BusyMode='auto'|'steer'|'queue'
export function busyMode(appearance:AdvancedPreferences,fallback:BusyMode):BusyMode{
 const value=appearance['hqn.sendWhileBusy']
 return value==='queue'||value==='steer'||value==='auto'?value:fallback
}
/** Only a Hermes chat can start background work. The saved choice stays as it is on OpenClaw. */
export function availableMode(mode:BusyMode,openClaw:boolean):BusyMode{return openClaw&&mode==='auto'?'steer':mode}
export function oppositeMode(mode:BusyMode):BusyMode{return mode==='queue'?'steer':'queue'}
export function conversationText(text:string){
 const value=text.trim()
 return !!value&&!/^(?:\/|\[(?:card answer|voice chat|Hermes HQ Auto)\]|<(?:card[-_]answer|voice[-_]chat)\b)/i.test(value)
}
export function typedSend(t:Thread,mode:BusyMode){
 if(t.profile.startsWith('room:')||t.files.length||t.links?.length||t.quoted||t.branch||t.held||
    t.prompts.length||t.queued.length||t.rows?.some(row => row.role==='user' && (row.delivery==='queued'||row.delivery==='unknown'))||
    t.readonly||t.archived||!conversationText(t.draft)||
    t.sid&&!t.modelSession)return
 const chosen=mode==='auto'&&t.sid&&!t.autoGuidance?'steer':mode
 // During a summary there's no live model request to redirect. Keep the
 // selected mode and let the normal queued submit carry its stable input ID.
 const steerGeneration=t.running&&!t.compacting&&t.sid&&chosen!=='queue'&&Number.isSafeInteger(t.generation)&&t.generation>0?t.generation:undefined
 return {mode:chosen,steerGeneration}
}
