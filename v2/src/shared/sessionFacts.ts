import type {SessionStats} from '../../vendor/hermes/gateway-contract.generated'
import type {Thread} from './types'
import {scrubCredentials} from './transcript'

export function sessionFacts(chat:Thread,stats?:SessionStats,gateway?:string){
  const u=chat.usage
  const number=(v?:number|null)=>v!=null&&Number.isFinite(v)&&v>=0?v.toLocaleString():undefined
  const spend=u?.cost_usd
  const entries:[string,string|undefined][]=[
    ['Gateway',gateway],['Bot',chat.profile],['Chat',chat.sid],['Stored chat',chat.storedId],
    ['Status',chat.cachedAt?'Offline copy':chat.readonly?'Read only':chat.archived?'Archived':chat.prompts.length?'Needs input':chat.running?'Working':'Idle'],
    ['Source',chat.source],['Project',chat.projectName],['Folder',chat.cwd],['Branch',chat.repoBranch],
    ['Model',chat.modelOverride?.model||chat.model||stats?.model],['Provider',chat.modelOverride?.provider||chat.provider||stats?.provider],
    ['Reasoning effort',chat.reasoning],['Service tier',chat.tier],
    ['Context used',number(stats?.context_tokens??u?.context_used)],['Context window',number(stats?.context_length??u?.context_max??chat.contextLength)],
    ['Input tokens',number(stats?.input_tokens??u?.input)],['Output tokens',number(stats?.output_tokens??u?.output)],
    ['Total tokens',number(stats?.total_tokens??u?.total)],['API calls',number(stats?.api_calls??u?.calls)],
    ['Compressions',number(stats?.compression_count??u?.compressions)],
    ['Reported cost',spend!=null&&Number.isFinite(spend)&&spend>=0?Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:6}).format(spend):undefined]
  ]
  return entries.flatMap(([label,value])=>typeof value==='string'&&value.trim()?
    [[label,scrubCredentials(value).replace(/[\u0000-\u001f]/g,' ').slice(0,2048)] as const]:[])
}
