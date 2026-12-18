import {get,toast,update} from './store'
import type {Message} from './shared/types'
import {errorText} from './shared/identity'
import {reactionList,reactionTarget,tapbacks} from './shared/reactions'

const pending=new Set<string>()
const mirror=new Map<string,Promise<void>>()
// Serialized per profile. A delayed response to On must never overwrite a later Off.
export function reflectReactions(profile:string,sid:string,on:boolean){
 const key='hq.reactions:'+profile
 const previous=mirror.get(profile)
 const job=(previous??Promise.resolve()).then(async()=>{
   const s=get()
   if(!s.prefs.appearance['hqn.reactions.touched']||!!s.prefs.appearance['hqn.reactions']!==on||s.host?.readOnly||
      s.status!=='online'||profile.startsWith('room:'))return
   if(localStorage.getItem(key)===String(on))return
   await window.hq.call('reactionSetting',{profile,sid,on})
   localStorage.setItem(key,String(on))
 }).catch(()=>{ /* The switch is local. Older gateways can’t mirror it. Try again on the next chat. */ })
 mirror.set(profile,job)
 void job.finally(()=>{if(mirror.get(profile)===job)mirror.delete(profile)})
}

export async function reactToMessage(key:string,id:string,choice:string){
 const state=get(),t=state.threads[key],m=t?.rows.find(r=>r.id===id)
 if(state.host?.readOnly||state.status!=='online'||!state.prefs.appearance['hqn.reactions']||!t?.sid||!m)return
 const target=reactionTarget(m,t)
 if(!target)return toast('Refresh this chat before reacting.')
 const {profile,sid}=t
 const lock=JSON.stringify([profile,sid,id])
 if(pending.has(lock))return
 const emoji=choice===m.reaction?null:choice
 if(emoji&&!tapbacks.some(([allowed])=>allowed===emoji))return
 pending.add(lock)
 reflectReactions(profile,sid,!!state.prefs.appearance['hqn.reactions'])
 const others=(m.reactions??[]).filter(r=>r.author!=='user')
 const preview=emoji?[...others,{author:'user',emoji}]:others
 function patch(change:Partial<Message>,ifPending=false){
  update(key,t=>{
   if(t.profile!==profile||t.sid!==sid)return t
   return {...t,rows:t.rows.map(r=>r.id===id&&(!ifPending||r.reactions===preview)?{...r,...change}:r)}
  })
 }
 patch({reaction:emoji??undefined,reactions:preview})
 try {
  const result=await window.hq.rpc(profile,'message.react',{session_id:sid,emoji,author:'user',...target})
  if(!Array.isArray(result.reactions))throw Error('The Bot could not confirm that reaction.')
  const reactions=reactionList(result.reactions)
  const row=Number.isSafeInteger(result.row_id)&&result.row_id>0?result.row_id:m.reactionRow
  patch({reactions,reaction:reactions?.find(r=>r.author==='user')?.emoji,reactionRow:row},true)
 }catch(e){
  patch({reactions:m.reactions,reaction:m.reaction},true)
  const reason=errorText(e)
  if(/-32601|method not found|unknown method|no such method/i.test(reason)){
    if(get().threads[key]?.sid===sid)update(key,{reactionsMissing:true})
    toast('This gateway doesn’t support reactions.')
  }else toast(reason)
 }finally{pending.delete(lock)}
}
