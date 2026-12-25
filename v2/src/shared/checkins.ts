import {record,string} from './identity'

export const pluginName='hermes-hq-proactive'
export const pluginSource='mrcharlesiv/hermes-hq-plugins/'+pluginName
export type CheckValue=boolean|string|number|string[]
export type CheckField={key:string;name:string;value:CheckValue;options?:Record<string,string>;range?:[number,number];kind?:'time'|'text'|'bots';description?:string;main?:boolean;since?:string}
export const checkGroups:Record<string,CheckField[]>={
 'Delivery':[
  {key:'autonomy_mode',name:'Speak up',value:'prep',options:{observe:'Quiet tracking',prep:'Send suggestions',full:'Overdue first'}},
  {key:'finds_go_to',name:'Send suggestions to',value:'chat',options:{chat:'Bot chat',ideas:'Tasks · Ideas',page:'Check-ins only'}},
  {key:'daily_message_budget',name:'Extra nudges a day',value:1,range:[0,10]},
  {key:'chat_lookup',name:'Look up details in chat',value:true},
 ],
 'Schedule':[
  {key:'checkin_days',name:'Active days',value:'daily',options:{daily:'Every day',weekdays:'Weekdays'}},
  {key:'morning_checkin',name:'Morning check-in',value:true},
  {key:'checkin_time',name:'Morning time',value:'08:00',kind:'time'},
  {key:'morning_all_clear',name:'Include an all clear',value:true},
  {key:'midday_checkin',name:'Midday check-in',value:false},
  {key:'midday_time',name:'Midday time',value:'13:00',kind:'time'},
  {key:'live_radar_hours',name:'Daytime heads-ups',value:0,options:{0:'Off',2:'Every 2 hours',3:'Every 3 hours',4:'Every 4 hours'}},
  {key:'evening_lookahead',name:'Night-before heads-up',value:false,since:'0.7.0-beta.1'},
  {key:'evening_time',name:'Evening time',value:'20:30',kind:'time',since:'0.7.0-beta.1'},
  {key:'quiet_start',name:'Quiet hours start',value:'22:00',kind:'time'},
  {key:'quiet_end',name:'Quiet hours end',value:'08:00',kind:'time'},
 ],
 'What to watch':[
  {key:'scan_recent_chats',name:'Read recent chats',value:true},
  {key:'scout_tools_enabled',name:'Read connected apps',value:true,description:'Include linked mail, calendar and work apps.'},
  {key:'watch_all_bots',name:'Read other Bots’ reports',value:true,main:true},
  {key:'watch_bots',name:'Teammate Bots',value:[],kind:'bots',main:true},
  {key:'gbrain_enabled',name:'Read GBrain knowledge',value:false,since:'0.8.0-beta.3'},
  {key:'focus_note',name:'Watch for',value:'',kind:'text'},
  {key:'skip_note',name:'Leave alone',value:'',kind:'text'},
 ],
 'Follow-ups and cost':[
  {key:'in_turn_enabled',name:'Bring up open items during chats',value:true},
  {key:'max_context_loops',name:'Open items per chat',value:3,range:[0,8]},
  {key:'pattern_detection_enabled',name:'Detect recurring patterns',value:false},
  {key:'idle_sweep_enabled',name:'Refresh open items when idle',value:true},
  {key:'allow_llm_in_sweep',name:'Use the model while idle',description:'Uses your model allowance and may incur costs.',value:true},
  {key:'scan_lookback_hours',name:'Chat history in hours',value:72,options:{24:'1 day',48:'2 days',72:'3 days',168:'1 week',336:'2 weeks'}},
  {key:'stale_waiting_days',name:'Follow up after this many days',value:3,range:[1,30]},
  {key:'cli_read_enabled',name:'Allow read-only command-line tools',description:'Allow supported local tools to read mail and calendar directly.',value:false},
 ]
}
export const checkFields:CheckField[]=[{key:'enabled',name:'Check-ins',value:false},{key:'paused_until',name:'Pause',value:'',since:'0.8.0-beta.1',options:{'':'Resume',tomorrow:'Pause until tomorrow'}},...Object.values(checkGroups).flat()]
export const paces={
 Light:{morning_checkin:true,midday_checkin:false,live_radar_hours:0,evening_lookahead:false},
 Standard:{morning_checkin:true,midday_checkin:false,live_radar_hours:3,evening_lookahead:true},
 Attentive:{morning_checkin:true,midday_checkin:true,live_radar_hours:2,evening_lookahead:true}
}
export function atLeast(actual:string,required:string){
 const v=(s:string)=>{const m=/^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?(?:\+[\w.-]+)?$/.exec(s);return m&&[+m[1],+m[2],+m[3],m[4]?+m[4]:Infinity]}
 const a=v(actual),b=v(required)
 if(!a||!b)return false
 for(let i=0;i<4;i++)if(a[i]!==b[i])return a[i]>b[i]
 return true
}
export function quiet(time:string,start:string,end:string){
 return start>end?time>=start||time<end:time>=start&&time<end
}
export type CheckItem={id:string;kind:'loop'|'offer'|'task';title:string;detail:string;due?:string;draft?:boolean;sent?:boolean;urgent?:boolean;tier?:number;info?:Record<string,string>}
export type CheckStatus={version:string;settings:Record<string,CheckValue>;zone:string;next:string;note:string;summary:string;problem:string;retry?:string;available:boolean;paused:boolean;pending:number;used:number;budget?:number;metric:'nudges'|'suggestions';live?:import('./proactivity').CheckLive}
export const usageLabel=(s:CheckStatus)=>s.used+(s.budget===undefined?'':' of '+s.budget)+' '+(s.metric==='nudges'?(s.used===1&&!s.budget?'nudge':'nudges'):(s.used===1&&!s.budget?'suggestion':'suggestions'))+' today'
export type CheckOverview={status:CheckStatus;items:CheckItem[];history:{id:string;when:string;slot:string;outcome:string;count:number}[]}
export type CheckRequest={profile:string}&(
 {action:'overview'|'now'|'retry'}|
 {action:'change';version:string;changes:Record<string,CheckValue>;before:Record<string,CheckValue>}|
 {action:'respond';kind:'loop'|'offer';id:string;accept:boolean;title:string}
)
// The editor and the request use the same limits.
export function fieldIssue(field:CheckField,v:unknown){
 if(typeof field.value!==typeof v||
    field.kind==='time'&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(string(v))||
    field.kind==='text'&&string(v).length>2000||
    field.options&&!Object.hasOwn(field.options,String(v))||
    field.range&&!(typeof v==='number'&&Number.isInteger(v)&&v>=field.range[0]&&v<=field.range[1]))
  return field.range?field.name+' must be a whole number from '+field.range[0]+' to '+field.range[1]+'.':'Check the value for '+field.name+'.'
}
export function validateSettings(q:Extract<CheckRequest,{action:'change'}>,current:CheckStatus,profiles:string[]){
 const required='0.6.0-beta.6'
 if(!atLeast(current.version,required)||q.version!==current.version)throw Error('Check the plugin version and refresh these settings.')
 const changes:Record<string,CheckValue>={}
 for(const [key,v] of Object.entries(record(q.changes))){
   const field=checkFields.find(f=>f.key===key)
   const seen=record(q.before)[key]
   if(!field||field.main && q.profile!=='default'||field.since&&!atLeast(q.version,field.since)||
      key==='finds_go_to'&&v==='page'&&!atLeast(q.version,'0.8.0-beta.1')||
      key==='gbrain_enabled'&&v===true&&!current.available)throw Error('This check-in option is unavailable.')
   if(JSON.stringify(seen)!==JSON.stringify(current.settings[key]))throw Error('These settings changed elsewhere. Refresh before saving.')
   const issue=fieldIssue(field,v)
   if(issue)throw Error(issue)
   if(field.kind==='bots'&&(!Array.isArray(v)||new Set(v).size!==v.length||v.some(id=>id==='default'||!profiles.includes(id))))
     throw Error('Check the value for '+field.name+'.')
   changes[key]=v as CheckValue
 }
 if(!Object.keys(changes).length)throw Error('Choose a setting to update.')
 return changes
}
export const validDeckId=(id:unknown)=>/^[\w-]{1,64}$/.test(string(id))&&!Object.hasOwn(Object.prototype,string(id))
export type SuggestionState='hidden'|'started'|'expired'|'pending'
export type DeckSnapshot={states:Record<string,SuggestionState>;complete:boolean;canUndo:boolean;available:boolean}
export type DeckRequest={profile:string;action:'sync'|'read'|'hide'|'undo';id?:string}
export function readStates(payload:unknown){
 const entries=record(payload).states
 if(!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('The gateway did not confirm suggestion states.')
 const states:Record<string,SuggestionState>=Object.create(null)
 for(const [id,value] of Object.entries(entries)){
   const state=string(value).toLowerCase()
   if(validDeckId(id)&&['pending','hidden','expired','started'].includes(state))states[id]=state as SuggestionState
 }
 return {states,complete:Object.keys(entries).length<500&&Object.keys(entries).length===Object.keys(states).length}
}
export function mergeStates(previous:Record<string,SuggestionState>,remote:ReturnType<typeof readStates>){
 const states={...previous}
 for(const [id,state] of Object.entries(states)){
  if(state==='hidden' && (remote.states[id]==='pending'||remote.complete&&!remote.states[id]))delete states[id]
 }
 for(const [id,state] of Object.entries(remote.states)){
   if(state!=='pending'&&states[id]!=='started'&&states[id]!=='expired')Object.defineProperty(states,id,{value:state,enumerable:true,writable:true,configurable:true})
 }
 return states
}
