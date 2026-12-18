import { gatewayStatus, usageSource } from '../gatewayUsage'
import { ApprovalReview } from './ApprovalReview'
import {useState} from 'react'
import {Copy,RefreshCw} from 'lucide-react'
import type { Bot,Thread } from '../shared/types'
import type { ModelOptionProvider } from '../../vendor/hermes/gateway-contract.generated'
import {sessionFacts} from '../shared/sessionFacts'
import {modes,type ApprovalMode,type ChatControls,type ModelChange} from '../shared/modelPreferences'
import {onDemand,providerLimits} from '../shared/usageLimits'
import {errorText} from '../shared/identity'
import {Button,Feedback,Row,Section,Select,Toggle,copy,useResource} from './ui'
import {get,loadChat,toast,update,useHQ} from '../store'
import {ProviderDetails} from './UsageMeter'

export function ChatModelPanel({bot,thread,chatKey,controls,refresh,providers,locked,busy,saving}:{
  bot:Bot;thread:Thread;chatKey:string;controls?:ChatControls;refresh:()=>void;providers:ModelOptionProvider[];
  locked:string;busy:boolean;saving:(v:boolean)=>void
}){
 const {profile,sid,revision,generation}=thread
 const host=useHQ(s=>s.host)
 const source = usageSource(host)
 const stats=useResource(async()=>source==='providers'&&sid&&!thread.cachedAt?window.hq.rpc(profile,'session.stats',{session_id:sid}):undefined,[profile,sid,source,thread.cachedAt])
 const requested=providers.filter(p=>p&&onDemand(p)).map(p=>p.slug).sort().join(',')
 const nousCredits=providers.some(p=>p.slug==='nous'&&!p.is_user_defined&&p.authenticated!==false&&!(p.plan_usage?.gauges?.length||p.plan_usage?.paused_reason))
 const limits=useResource(async()=>{
   if(thread.cachedAt || source === 'unavailable')return []
   if(source === 'status')return (await gatewayStatus(profile)).groups
   const [catalog,bars]=await Promise.all([
     requested?window.hq.rpc(profile,'model.options',{include_unconfigured:false,picker_usage:true}).catch(()=>undefined):undefined,
     nousCredits?window.hq.rpc(profile,'usage.bars',{}).catch(()=>undefined):undefined
   ])
   return providerLimits({providers,current:thread.modelOverride?.provider||thread.provider||bot.provider,demand:catalog?.providers,bars,stats:stats.value,gauge:thread.usage?.plan_gauge,now:Date.now()})
 },[profile,sid,thread.cachedAt,source,requested,nousCredits,providers.length,stats.value])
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
     toast(q.action==='approvals'?'Approval mode updated for '+bot.name:'Chat controls updated')
   }catch(e){fail(errorText(e));refresh()}
   finally{ask(undefined);saving(false)}
 }
 return <div className="dialog-body chat-model-panel">
   {target&&thread.modelSession&&!disabled&&<Section>
     <Row detail={'Use '+bot.name+'’s configured model in this chat.'} action={()=>void apply({...target,action:'reset'})}>Restore Bot model</Row>
   </Section>}
   {target&&(mode||access!==undefined)&&<Section title="Approvals">
     {review ? <ApprovalReview name={bot.name} review={review} disabled={disabled} cancel={()=>ask(undefined)}
       apply={()=>void apply(review)}/> : <>
       {mode&&<Row detail={'All chats and jobs for '+bot.name} right={<fieldset className="model-mode" disabled={disabled}>
         <Select label="Bot approval mode" value={mode} options={modes.map(id=>[id,id[0].toUpperCase()+id.slice(1)])}
           change={v=>{if(v!==mode)ask({...target,action:'approvals',expected:mode,mode:v as ApprovalMode,reviewed:true})}}/>
       </fieldset>}>Approval mode</Row>}
       {access!==undefined&&<Row detail={access?'Approval prompts are bypassed in this chat.':mode==='off'?'Approval prompts are off for this Bot.':'Skip approval prompts for this chat only.'}
         right={<Toggle label="Full access for this chat" on={access} disabled={disabled||(!access&&mode==='off')}
         change={on=>{const q:ModelChange={...target,action:'access',expected:access,on,reviewed:on}
          if(on)ask(q);else void apply(q)}}/>}>Full access</Row>}
     </>}
     {locked&&<p className="hint">{locked}</p>}
   </Section>}
   {error&&<p className="error" role="alert">{error}</p>}
   <Section title="Session details" action={<Button icon={Copy} label="Copy session details" plain onClick={()=>void copy(facts.map(([label,value])=>label+' · '+value).join('\n'))}/>}>
     <Feedback {...stats}/>
     {facts.map(([label,value])=><Row key={label} detail={value}>{label}</Row>)}
   </Section>
   {source !== 'unavailable' && <Section title="Plan limits"  action={<Button icon={RefreshCw} label="Refresh session and limits" plain onClick={()=>{stats.reload();limits.reload();refresh()}}/>}>
     <Feedback {...limits}/>
     {limits.value?.length===0&&<Row>No plan limits reported.</Row>}
     {limits.value?.map((group,i)=><ProviderDetails key={group.slug+i} group={group} mode="single" now={Date.now()}/>)}
   </Section>}
 </div>
}
