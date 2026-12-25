import {create} from 'zustand'
import type {BrowserCommand,BrowserEvent,BrowserState,PageOwner,SavedPages} from './shared/browser'

export type BrowserTab= BrowserState & {id:string;unloaded?:boolean}
type Pages={tabs:BrowserTab[]; selected:string; owner:PageOwner; pins:string[]; remember:boolean; warn:(reason:unknown)=>void}

// Only addresses and a selected page cross launches. Restored background pages
// have no network activity until selected and never borrow another chat's tabs.
export const usePages=create<Record<string,Pages>>(()=>({}))
export const browserCommand=(command:BrowserCommand)=>window.hq.call('browser',command)

function fresh(url=''):BrowserTab {
  return {id:crypto.randomUUID(),url,title:'',loading:false,back:false,forward:false,unloaded:!!url}
}
function persist(pages:Pages){
  if(!pages.remember||!pages.owner.sid)return
  const active=pages.tabs.find(t=>t.id===pages.selected)?.url
  void window.hq.call('browserHistory',{...pages.owner,action:'save',active,pages:pages.tabs.map(tab=>tab.url)}).catch(pages.warn)
}
function replace(scope:string,pages:Pages,save=true) {
  usePages.setState({[scope]:pages})
  if(save)persist(pages)
}
export function rememberPages(remember:boolean) {
  for(const [key,pages] of Object.entries(usePages.getState()))replace(key,{...pages,remember},remember)
}
export function relinkBrowser(scope:string,sid:string){
  const pages=usePages.getState()[scope]
  if(!pages||pages.owner.sid)return
  void browserCommand({action:'bind',id:scope,sid}).catch(pages.warn)
  replace(scope,{...pages,owner:{...pages.owner,sid}})
}

export async function startPages(owner:PageOwner,remember:boolean,signIns:boolean,url:string|undefined,valid:()=>boolean,warn:Pages['warn']){
  const scope=crypto.randomUUID()
  let saved:SavedPages={pins:[],pages:[]}
  try{saved=await window.hq.call('browserHistory',{action:'restore',scope,...owner,remember,signIns})}
  catch(e){remember=false;warn(e)}
  if(!valid())return
  const urls=saved.pages
  if(url&&!urls.includes(url))urls.push(url)
  const tabs=urls.length?urls.map(fresh):[fresh()]
  const selected=tabs.find(t=>t.url===(url||saved.active))??tabs[0]
  replace(scope,{owner,remember,warn,tabs,selected:selected.id,pins:saved.pins},!!url)
  if(selected.url)loadPage(scope,selected.id,selected.url)
  return scope
}
export function newTab(scope:string,url=''){
  const pages=usePages.getState()[scope]
  if(!pages)return
  const existing=url&&pages.tabs.find(t=>t.url===url)
  if(existing)return selectTab(scope,existing.id)
  if(pages.tabs.length>=32)return pages.warn('Close a tab before opening another.')
  const tab=fresh(url)
  replace(scope,{...pages,tabs:[...pages.tabs,tab],selected:tab.id})
  if(url)loadPage(scope,tab.id,url)
}
export function selectTab(scope:string,id:string){
  const pages=usePages.getState()[scope], tab=pages?.tabs.find(t=>t.id===id)
  if(!tab)return
  replace(scope,{...pages,selected:id})
  if(tab.unloaded)loadPage(scope,id,tab.url)
}
export async function pinPage(scope:string,url:string,enabled:boolean){
  const current=usePages.getState()[scope]
  const result=await window.hq.call('browserHistory',{...current.owner,action:'pin',url,enabled})
  for(const [key,pages] of Object.entries(usePages.getState())){
    if(pages.owner.profile===current.owner.profile)
      replace(key,{...pages,pins:result.pins},false)
  }
}
export async function forgetPages(scope:string){
  const pages=usePages.getState()[scope]
  await window.hq.call('browserHistory',{...pages.owner,action:'forget'})
  const current=usePages.getState()[scope]
  const tab=fresh()
  replace(scope,{...current,tabs:[tab],selected:tab.id},false)
  await Promise.all(current.tabs.map(t=>browserCommand({action:'close',id:t.id})))
}
export async function clearSiteData(scope:string){
  const pages=usePages.getState()[scope]
  if(!pages)return
  await browserCommand({action:'clearData',id:scope})
  for(const [key,active] of Object.entries(usePages.getState())){
    if(active.owner.profile!==pages.owner.profile)continue
    const tab=fresh()
    replace(key,{...active,tabs:[tab],selected:tab.id},false)
  }
}
export function closeTab(scope:string,id:string){
  const pages=usePages.getState()[scope]
  const index=pages.tabs.findIndex(tab=>tab.id===id)
  const tabs=pages.tabs.filter(tab=>tab.id!==id)
  if(!tabs.length)tabs.push(fresh())
  const selected=(id!==pages.selected&&tabs.find(t=>t.id===pages.selected))||tabs[index]||tabs.at(-1)!
  replace(scope,{...pages,tabs,selected:selected.id})
  if(selected.unloaded)loadPage(scope,selected.id,selected.url)
  return browserCommand({action:'close',id})
}

function update(scope:string,id:string,change:Partial<BrowserTab>){
  const pages=usePages.getState()[scope]
  const old=pages?.tabs.find(t=>t.id===id)
  if(!old)return
  const tabs=pages.tabs.map(tab=>tab.id===id?{...tab,...change}:tab)
  replace(scope,{...pages,tabs},!!change.url&&change.url!==old.url)
}
export function loadPage(scope:string,id:string,url:string){
  // Create the native surface before React reports its bounds.
  const pending=browserCommand({action:'go',scope,id,url})
  update(scope,id,{url,loading:true,unloaded:false,error:undefined})
  void pending.catch(()=>update(scope,id,{loading:false,error:'Couldn’t open this address.'}))
}

export function browserEvent(event:BrowserEvent,active:string|undefined,close:()=>void){
  const pages=usePages.getState()
  if('state' in event||'detached' in event||'sharing'in event||'marks'in event){
    const scope=Object.keys(pages).find(key=>pages[key].tabs.some(t=>t.id===event.id))
    if(scope)update(scope,event.id,'state' in event?event.state:'sharing'in event?{sharing:event.sharing}:'marks'in event?{marks:event.marks}:{detached:event.detached})
    return
  }
  if(!active||pages[active]?.selected!==event.id)return
  if('open'in event)newTab(active,event.open)
  if('shortcut'in event)window.dispatchEvent(new CustomEvent('hq.browser.command',{detail:event.shortcut}))
  if('match'in event)window.dispatchEvent(new CustomEvent('hq.browser.match',{detail:event.match}))
  if('escape'in event){
    const end=document.querySelector<HTMLButtonElement>('.browser-pane [data-close-find]')
    if(end)end.click()
    else close()
  }
  if('address'in event)document.querySelector<HTMLInputElement>('#browser-address')?.select()
}
