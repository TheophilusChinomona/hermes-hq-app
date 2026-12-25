import { record,string } from './identity'
import type { AdvancedPreferences } from './sync'
import type { Thread } from './types'
import type { ModelOptionProvider } from '../../vendor/hermes/gateway-contract.generated'
export type ApprovalMode='manual'|'smart'|'off'
export type ChatControls={mode?:ApprovalMode; fullAccess?:boolean;fast?:boolean;canFast?:boolean}
export type ModelChange={profile:string;sid:string;generation:number;revision:number;
  /** Chosen while the chat was busy. It is for the next reply, so the chat may have moved on since. */
  waiting?:boolean}&(
  | {action:'model';model:string;provider:string;effort?:string;confirm?:string}
  | {action:'reset'}
  | {action:'access'|'fast';expected:boolean;on:boolean;reviewed?:boolean;command?:string}
  | {action:'approvals';expected:ApprovalMode;mode:ApprovalMode;reviewed:boolean})
/** `deferred`: used from the next reply. `carry`: the gateway couldn't keep it, so the next message has to bring it. */
export type ControlResult={deferred?:boolean;carry?:boolean;warning?:string;token?:string;model?:string;provider?:string;controls?:ChatControls}
/** A reply, a queue or a question is in the way, so a chat setting is for the next reply. */
export const settingWaits=(t?:Pick<Thread,'sid'|'running'|'submitting'|'prompts'|'queued'>)=>
  !!t?.sid&&(t.running||!!t.submitting||t.prompts.length>0||t.queued.length>0)
export const modes:ApprovalMode[]=['manual','smart','off']
export function approvalMode(v:unknown){return modes.find(mode=>mode===v)}
export const modelKeys={
  folded:'hq.models.folded-providers|{account}',
  stars:'hermes.desktop.favorite-models|{account}',
  presets:'hermes.desktop.model-presets|{account}',
  recent:'dispatch.chat.recentModels|{account}'
}
export const modelKey=(provider:string,model:string)=>provider+'::'+model
// Native favorites allow the provider slug to change case. Model IDs and
// the provider sent to the gateway must retain their original spelling.
export function favoriteKey(key:string){
  const at=key.indexOf('::')
  return at<0?key:key.slice(0,at).toLowerCase()+key.slice(at)
}
export type SavedModel={provider:string;id:string;name:string;providerName?:string}
export type Preset={effort?:string;fast?:boolean}
export function foldedProviders(settings:AdvancedPreferences){
 const list=settings[modelKeys.folded]
 return new Set<string>(Array.isArray(list)?list.filter((s):s is string=>typeof s==='string'&&!!s):[])
}
export function foldProvider(settings:AdvancedPreferences,provider:string){
 const folded=foldedProviders(settings)
 if(folded.has(provider))folded.delete(provider)
 else folded.add(provider)
 const next={...settings}
 if(folded.size)next[modelKeys.folded]=[...folded].sort()
 else delete next[modelKeys.folded]
 return next
}
export function modelLibrary(settings:AdvancedPreferences) {
  const keys=settings[modelKeys.stars]
  const stars=Array.isArray(keys)?[...new Set(keys.filter((key):key is string=>typeof key==='string'&&key.includes('::')&&key.length<=1024))].slice(0,500):[]
  const saved=settings[modelKeys.recent]
  const seen=new Set<string>()
  const recent=Array.isArray(saved)?saved.flatMap(entry=>{
    const row=record(entry)
    const id=string(row.id),provider=string(row.provider)
    const key=favoriteKey(modelKey(provider,id))
    if(!id||!provider||seen.has(key))return []
    seen.add(key)
    return [{id,provider,name:string(row.name)||id,providerName:string(row.providerName)}]
  }).slice(0,3):[]
  const presets=record(settings[modelKeys.presets])
  const favorites=new Set(stars.map(favoriteKey))
  return {stars,favorites,recent,preset(provider:string,id:string):Preset {
    const p=record(presets[modelKey(provider,id)])
    const fast=typeof p.fast==='boolean'?p.fast:typeof p.serviceTier==='string'?p.serviceTier!=='normal':undefined
    return {effort:typeof p.effort==='string'?p.effort:undefined,fast}
  }}
}
export function toggleModel(settings:AdvancedPreferences,key:string){
  const {stars,favorites}=modelLibrary(settings)
  const target=favoriteKey(key)
  return {...settings,[modelKeys.stars]:favorites.has(target)?stars.filter(k=>favoriteKey(k)!==target):[...stars,key]}
}
export function rememberModel(settings:AdvancedPreferences,choice:SavedModel,patch:Preset) {
  const {recent,preset}=modelLibrary(settings)
  const key=modelKey(choice.provider,choice.id)
  const saved={...preset(choice.provider,choice.id)}
  if(patch.effort!==undefined)saved.effort=patch.effort
  if(patch.fast!==undefined)saved.fast=patch.fast
  const presets={...record(settings[modelKeys.presets])}
  if(saved.effort!==undefined||saved.fast!==undefined)presets[key]=saved
  return {...settings,[modelKeys.presets]:presets,
    [modelKeys.recent]:[choice,...recent.filter(m=>favoriteKey(modelKey(m.provider,m.id))!==favoriteKey(key))].slice(0,3)}
}
/** What Copy Price puts on the clipboard. Nothing for a model with no price listed. */
export function priceLine(provider:ModelOptionProvider|undefined,id:string,name:string){
  const text=modelPrice(provider,id)
  return text==='Price unavailable'||text==='Checking price…'?undefined:name+': '+text
}
export function modelPrice(provider:ModelOptionProvider|undefined,id:string){
  const price=provider?.pricing?.[id]
  if(price?.free)return 'Free'
  if(!price)return provider?.pricing_pending?'Checking price…':'Price unavailable'
  const value=(v:unknown)=> typeof v==='string'&&/^\$?\d+(?:\.\d+)?$/.test(v.trim()) ? '$'+v.trim().replace(/^\$/,'') : ''
  const input=value(price.input),output=value(price.output)
  if(!input&&!output)return 'Price unavailable'
  return [input&&input+' in',output&&output+' out'].filter(Boolean).join(' · ')+' per 1M tokens'
}
