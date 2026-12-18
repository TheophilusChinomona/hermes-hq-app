import type {State,Preferences} from './store'
import {keyFor} from './shared/identity'
import {readChoice,type LocalRead} from './shared/readMark'
const enabled=(s:State)=>s.prefs.synced.includes('sessions')&&!!s.host&&s.host.engine!=='openclaw'&&!s.host.readOnly
export function localMark(state:State,profile:string,unread:boolean,force=false):Partial<Preferences>{
 if(!enabled(state))return {}
 const bot=state.bots.find(b=>b.id===profile)
 if(!bot?.session||bot.members)return {}
 const old=state.prefs.readMarks[profile]
 const previous=old?.sid===bot.session?old:undefined
 const top=state.threads[keyFor(profile)]
 const through=Math.max(bot.lastActive,top?.sid===bot.session?top.rows.at(-1)?.time??0:0)
 if(!unread&&(!through||!force&&(previous?.watermark??0)>=through&&!previous?.owed))return {}
 if(previous?.owed?.through===through&&previous.owed.unread===unread)return {}
 return {readMarks:{...state.prefs.readMarks,[profile]:{...previous,sid:bot.session,owed:{through,unread}}}}
}

export function startReadSync(get:()=>State,save:(p:Partial<Preferences>)=>void,
 subscribe:(f:(s:State,old:State)=>void)=>()=>void){
 let stop=false,active=false,retry=false
 let timer:ReturnType<typeof setTimeout>|undefined
 const ok=()=>!stop&&enabled(get())&&get().status==='online'
 function schedule(after=450){
  if(!ok())return
  clearTimeout(timer)
  timer=setTimeout(()=>void run(),after)
 }
 const last=new Map<string,number>()
 async function run(){
  if(!ok())return
  if(active){retry=true;return}
  active=true
  let pending=false
  const q=get().bots.filter(b=>b.session&&!b.members&&!b.hidden)
   .sort((a,b)=>Number(!!get().prefs.readMarks[b.id]?.owed)-Number(!!get().prefs.readMarks[a.id]?.owed))
  async function work(){
   while(q.length&&ok()){
    const bot=q.shift()!
    const profile=bot.id,sid=bot.session!
    const before=get().prefs.readMarks[profile]
    const old=before?.sid===sid?before:undefined
    const identity=keyFor(profile,sid)
    if(!old?.owed && (document.hidden||Date.now()-(last.get(identity)??0)<55000))continue
    last.set(identity,Date.now())
    try{
     const result=await window.hq.call('readMark',{profile,sid,intent:old?.owed})
     const s=get()
     const fresh=s.bots.find(b=>b.id===profile)
     if(!ok()||fresh?.session!==sid)continue
     if(s.prefs.readMarks[profile]!==before){pending=true;continue}
     if(result.unsupported&&!old?.owed)continue
     const action=readChoice(result,fresh.lastActive,document.hasFocus()&&s.key===keyFor(profile)&&!s.workspace&&!s.noChat,old?.watermark)
     const item:LocalRead={sid,watermark:result.watermark}
     const change:Partial<Preferences>={}
     if(action==='read'){
       if(s.prefs.unread.includes(profile))change.unread=s.prefs.unread.filter(v=>v!==profile)
       const time=Math.max(fresh.lastActive,result.activity)
       if(time>(s.prefs.seen[profile]??0))change.seen={...s.prefs.seen,[profile]:time}
     }
     if((result.moved||action==='unread')&&!s.prefs.unread.includes(profile))change.unread=[...s.prefs.unread,profile]
     if(!old||old.owed||item.watermark!==old.watermark)change.readMarks={...s.prefs.readMarks,[profile]:item}
     if(Object.keys(change).length)save(change)
    }catch{ /* Keep this account's pending mark for reconnect. */ }
   }
  }
  try{await Promise.all([work(),work()])}finally{active=false;if(pending||retry){retry=false;schedule()}}
 }
 const off=subscribe((s,prev)=>{
   if(s.prefs.synced!==prev.prefs.synced&&!s.prefs.synced.includes('sessions')&&Object.keys(s.prefs.readMarks).length){
     last.clear();save({readMarks:{}});return
   }
   if(s.status!==prev.status||s.host!==prev.host||s.prefs.synced!==prev.prefs.synced||!prev.bots.length&&s.bots.length||
     s.prefs.readMarks!==prev.prefs.readMarks&&Object.entries(s.prefs.readMarks).some(([k,v])=>v?.owed&&prev.prefs.readMarks[k]!==v))schedule()
 })
 const reload=()=>{last.clear();schedule()}
 window.addEventListener('hq.request.sync',reload)
 const every=setInterval(()=>{if(!document.hidden)schedule()},60000)
 schedule()
 return ()=>{stop=true;clearTimeout(timer);clearInterval(every);off();window.removeEventListener('hq.request.sync',reload)}
}
