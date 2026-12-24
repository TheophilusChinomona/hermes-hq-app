import { uiText } from '../shared/localization'
import { useUsage, useUsageProfile } from './useUsage'
import { ApprovalReview } from './ApprovalReview'
import { ChatApprovals } from './ChatApprovals'
import {useState} from 'react'
import {Copy,RefreshCw} from 'lucide-react'
import type { Bot,Thread } from '../shared/types'
import {sessionFacts} from '../shared/sessionFacts'
import {modes,type ApprovalMode,type ChatControls,type ModelChange} from '../shared/modelPreferences'
import {modelCatalog} from '../shared/providerMenus'
import {errorText} from '../shared/identity'
import {Button,Feedback,Row,Section,Select,Toggle,copy} from './ui'
import {get,loadChat,toast,update,useHQ} from '../store'
import {ProviderDetails} from './UsageMeter'

export function ChatModelPanel({bot,thread,chatKey,controls,refresh,locked,busy,saving}:{
  bot:Bot;thread:Thread;chatKey:string;controls?:ChatControls;refresh:()=>void;
  locked:string;busy:boolean;saving:(v:boolean)=>void
}){
 const {profile,sid,revision,generation}=thread
 const host=useHQ(s=>s.host)
 const menus=useHQ(s=>s.prefs.providerPrefs)
 const entry=useUsageProfile(profile)
 const current=thread.modelOverride?.provider||thread.provider||bot.provider
 const {source,stats,limits,groups,now}=useUsage(entry,{
   sid,current,gauge:thread.usage?.plan_gauge,offline:!!thread.cachedAt,
   select:rows=>modelCatalog(menus,rows,current,thread.modelOverride?.model||thread.model||bot.model)
 })
 const [review,ask]=useState<ModelChange>()
 const [error,fail]=useState('')
 const target=revision!==undefined&&sid?{profile,sid,generation,revision}:undefined
 const facts=sessionFacts(thread,stats.value,host?.gatewayName||host?.machine)
 const mode=controls?.mode
 const access=controls?.fullAccess
 const disabled=!!locked||!target||!!host?.readOnly||busy
 async function apply(q:ModelChange){
   if(disabled||get().key!==chatKey)return
   fail('')
   saving(true)
   try {
     await window.hq.call('modelChange',q)
     if(q.action==='reset')update(chatKey,{modelOverride:undefined})
     await loadChat(chatKey,true)
     refresh()
     toast(q.action==='approvals'?'Approval mode updated for '+bot.name:uiText("Chat controls updated"))
   }catch(e){fail(errorText(e));refresh()}
   finally{ask(undefined);saving(false)}
 }
 return <div className="dialog-body chat-model-panel">
   {target&&thread.modelSession&&!disabled&&<Section>
     <Row detail={'Use '+bot.name+'’s configured model in this chat.'} action={()=>void apply({...target,action:'reset'})}>{uiText("Restore Bot model")}</Row>
   </Section>}
   {target&&(mode||access!==undefined)&&<Section title={uiText("Approvals")}>
     {review ? <ApprovalReview name={bot.name} review={review} disabled={disabled} cancel={()=>ask(undefined)}
       apply={()=>void apply(review)}/> : <>
       {mode&&<Row detail={'All chats and jobs for '+bot.name} right={<fieldset className="model-mode" disabled={disabled}>
         <Select label={uiText("Bot approval mode")} value={mode} options={modes.map(id=>[id,id[0].toUpperCase()+id.slice(1)])}
           change={v=>{if(v!==mode)ask({...target,action:'approvals',expected:mode,mode:v as ApprovalMode,reviewed:true})}}/>
       </fieldset>}>{uiText("Approval mode")}</Row>}
       {access!==undefined&&<Row detail={access?uiText("Approval prompts are bypassed in this chat."):mode==='off'?uiText("Approval prompts are off for this Bot."):uiText("Skip approval prompts for this chat only.")}
         right={<Toggle label={uiText("Full access for this chat")} on={access} disabled={disabled||(!access&&mode==='off')}
         change={on=>{const q:ModelChange={...target,action:'access',expected:access,on,reviewed:on}
          if(on)ask(q);else void apply(q)}}/>}>{uiText("Full access")}</Row>}
       <ChatApprovals key={target.sid} profile={profile} sid={target.sid} disabled={disabled}/>
     </>}
     {locked&&<p className="hint">{locked}</p>}
   </Section>}
   {error&&<p className="error" role="alert">{error}</p>}
   <Section title={uiText("Session details")} action={<Button icon={Copy} label={uiText("Copy session details")} plain onClick={()=>void copy(facts.map(([label,value])=>label+' · '+value).join('\n'))}/>}>
     <Feedback {...stats}/>
     {facts.map(([label,value])=><Row key={label} detail={value}>{label}</Row>)}
   </Section>
   {source !== 'unavailable' && <Section title={uiText("Plan limits")}  action={<Button icon={RefreshCw} label={uiText("Refresh session and limits")} plain onClick={()=>{limits.reload();refresh()}}/>}>
     <Feedback {...limits}/>
     {!limits.loading&&!limits.error&&!stats.loading&&!groups.length&&<Row>{uiText("No plan limits reported.")}</Row>}
     {groups.map((group,i)=><ProviderDetails key={group.slug+i} group={group} mode="single" now={now}/>)}
   </Section>}
 </div>
}
