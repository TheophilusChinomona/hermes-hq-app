import {record,string} from './identity'
import {headerModel} from './header-model'
import {modelKey} from './modelPreferences'
import type {AdvancedPreferences} from './sync'
import type {ModelOptionProvider} from '../../vendor/hermes/gateway-contract.generated'
export const providerKey=(id:string)=>id.trim().toLowerCase()
export const menuKey=(provider:string,id:string)=>modelKey(providerKey(provider),id.trim())
export function safeName(name:unknown){
 const label=string(name).trim()
 return label.length<=100&&!/[\x00-\x1f]|:\/\/|\b(?:sk-|api[_-]?key|bearer\s|ghp_|AIza)/i.test(label)?label:''
}
/** One order for every model menu: Nous Portal first, then names. Hermes floats
 * the current provider, which would move the list after each switch. */
export const compareProviders=(a:Pick<ModelOptionProvider,'slug'|'name'>,b:Pick<ModelOptionProvider,'slug'|'name'>)=>
  Number(b.slug==='nous')-Number(a.slug==='nous')||(a.name||a.slug).localeCompare(b.name||b.slug)
export const alias=(prefs:AdvancedPreferences,provider:string,model?:string)=>
  safeName(model?record(prefs.models)[menuKey(provider,model)]:record(prefs.providers)[providerKey(provider)])
export function nameChange(prefs:AdvancedPreferences,provider:string,label:string,id?:string){
 const prop=id?'models':'providers'
 const names={...record(prefs[prop])}
 const key=id?menuKey(provider,id):providerKey(provider)
 if(safeName(label))names[key]=safeName(label)
 else delete names[key]
 return {...prefs,[prop]:names}
}
export const hiddenKeys=(prefs:AdvancedPreferences)=>new Set(
  Array.isArray(prefs.hidden)?prefs.hidden.filter((k):k is string=>typeof k==='string'):[])
/** Switched off as a whole, whatever its single models say. */
export const providerOff=(prefs:AdvancedPreferences,provider:string)=>hiddenKeys(prefs).has(menuKey(provider,'*'))
export function hideModels(prefs:AdvancedPreferences,provider:string,ids:string[],hide:boolean):AdvancedPreferences{
 const hidden=hiddenKeys(prefs)
 for(const id of ids)if(hide)hidden.add(menuKey(provider,id));else hidden.delete(menuKey(provider,id))
 return {...prefs,hidden:[...hidden].sort()}
}
export const validModelId=(provider:string,id:string)=>id.trim()===id&&id!=='*'&&id.toLowerCase()!=='reset'&&!/\s/.test(id)&&!!headerModel({provider,model:id},{})
export function extras(prefs:AdvancedPreferences,provider:string){
 const list=record(prefs.extra)[providerKey(provider)]
 return Array.isArray(list)?list.filter((id):id is string=>typeof id==='string'&&validModelId(provider,id)):[]
}
export function editExtra(settings:AdvancedPreferences,provider:string,id:string,remove=false):AdvancedPreferences{
 const pick=id.trim()
 if(!validModelId(provider,pick))throw Error('Enter a model ID, without spaces, an address or a key.')
 const prefs=hideModels(settings,provider,[pick],false)
 const extra={...record(prefs.extra)}
 const key=providerKey(provider)
 const values=new Set(extras(prefs,provider))
 if(remove)values.delete(pick);else values.add(pick)
 if(values.size)extra[key]=[...values]
 else delete extra[key]
 return {...(remove?nameChange(prefs,provider,'',pick):prefs),extra}
}
export function menuModels(prefs:AdvancedPreferences,p:ModelOptionProvider){
 return [...new Set([...(p.featured_models??[]),...(p.models??[]),...extras(prefs,p.slug)])].filter(id=>!!headerModel({provider:p.slug,model:id},{}))
}
/** Hide a provider or a model from pickers without losing the active value.
 * Every request still uses the original IDs. */
export function modelCatalog(prefs:AdvancedPreferences,providers:ModelOptionProvider[],current?:string,model?:string,catalogOnly=false,starred?:(provider:string,id:string)=>boolean):ModelOptionProvider[]{
 const hidden=hiddenKeys(prefs)
 return providers.flatMap(p=>{
    const keep=current===p.slug?model:undefined
    const off=hidden.has(menuKey(p.slug,'*'))
    const ids=menuModels(prefs,p).filter(id=>!catalogOnly || p.models?.includes(id))
    if(keep&&!ids.includes(keep)&&headerModel({provider:p.slug,model:keep},{}))ids.unshift(keep)
    const visible=ids.filter(id=>id===keep||starred?.(p.slug,id)||(!off&&!hidden.has(menuKey(p.slug,id))))
    if(off&&!keep&&!visible.length)return []
    const missing=catalogOnly && keep && !p.models?.includes(keep)
    return [{...p,name:alias(prefs,p.slug)||p.name,models:visible,featured_models:[],
      ...(missing ? {unavailable_models:[...(p.unavailable_models??[]),keep]} : {})}]
 })
}
