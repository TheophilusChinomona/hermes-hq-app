import { Notification, dialog,systemPreferences,type BrowserWindow } from 'electron'
import type {AlertRouteBook} from './notificationRoutes'
import type {AnswerBook} from './answers'
import type {DesktopEvent} from '../src/shared/types'
import { notificationPreview } from '../src/shared/notificationPreview'
import {creditKey, noticeKey, matchesNotice, fingerprint, type Notice, type ClearNotices} from '../src/shared/notifications'

export function canAuthenticate(){
  try{return process.platform==='darwin' && systemPreferences.canPromptTouchID()}
  catch{return false}
}

type Entry = {route?:string; notice:Notice; window:Notification;timer?:NodeJS.Timeout}
export class DesktopAlerts {
  private active=new Map<string,Entry>()
  private reviewing=new Set<string>()
  get busy(){return this.reviewing.size>0}
  private seen=new Map<string,{at:number;stamp:string}>()
  constructor(private parent:()=>BrowserWindow|null, private show:()=>void,private emit:(event:DesktopEvent)=>void,
    private answers:AnswerBook,private remote:boolean,private routes?:AlertRouteBook){}
  private close(key:string){
    const item=this.active.get(key)
    if(!item)return
    this.active.delete(key)
    clearTimeout(item.timer)
    if(item.route)this.routes?.cancel(item.route)
    item.window.close()
  }
  clear(target:ClearNotices={}){
    this.routes?.clear(target)
    if (target.category === 'billing' && creditKey(target.eventId)) {
      // After a confirmed clear a second depletion can have the same id.
      for (const key of this.seen.keys()) {
        const [profile, , category, eventId] = JSON.parse(key)
        if (profile === target.profile && category === 'billing' && eventId === target.eventId) this.seen.delete(key)
      }
    }
    for(const [key,entry] of this.active)if(matchesNotice(entry.notice,target)){
      if(this.reviewing.has(key) && target.sid && !target.eventId && !target.category && !target.includeReminders)continue
      this.close(key)
    }
  }
  dispose(){
    for (const [key,entry] of this.active) {
      if(!entry.route){this.close(key);continue}
      clearTimeout(entry.timer)
      this.active.delete(key)
      for(const name of ['click','action','failed','close'])entry.window.removeAllListeners(name)
      if(!this.routes?.keep(entry.window))entry.window.close()
    }
    this.seen.clear()
  }
  send(notice:Notice){
    if(!Notification.isSupported()){
      if(notice.test)throw Error('This computer does not support desktop notifications.')
      return
    }
    // Groups, reminders and inbox deliveries also reach Notification Center.
    // Protect their text before caching it, leaving routing and approvals alone.
    notice={...notice,title:notificationPreview(notice.title,160),detail:notificationPreview(notice.detail,320)}
    const {profile,sid,task,title,detail,delivery,expires,decision}=notice
    const key=noticeKey(notice),now=Date.now(),stamp=fingerprint(notice)
    if(!title||expires && expires<=now){
      this.routes?.withdraw(notice)
      this.close(key)
      this.seen.delete(key)
      return
    }
    // Never let a replay duplicate a dismissed alert. A changed review is new.
    for(const [id,item] of this.seen)if(now-item.at>=300000)this.seen.delete(id)
    if(!notice.test && !task && this.seen.get(key)?.stamp===stamp)return
    this.close(key)
    if(!notice.test && !task)this.seen.set(key,{at:now,stamp})
    while(this.seen.size>512)this.seen.delete(this.seen.keys().next().value!)
    while(this.active.size>=100)this.close(this.active.keys().next().value!)
    const choices=notice.category==='approvals' && decision && sid && canAuthenticate() ?
      [...new Set(decision.choices.filter(c=>c==='once'||c==='deny'))] : []
    const tracked=this.routes?.remember(notice)
    if(tracked===false)return
    const n=new Notification({id:tracked,title,body:detail,
      actions:choices.map(choice=>({type:'button',text:choice==='once'?'Allow once…':'Deny…'}))})
    const entry:Entry={notice,window:n,route:tracked}
    this.active.set(key,entry)
    if(expires)entry.timer=setTimeout(()=>this.close(key),Math.min(2147483647,expires-now))
    const live=()=>this.active.get(key)===entry && (!expires||expires>Date.now())
    const release=()=>{
      if(tracked)this.routes?.cancel(tracked)
      if(this.active.get(key)===entry)this.active.delete(key)
      clearTimeout(entry.timer)
    }
    n.once('close',release)
    n.once('failed',()=>{
      release()
      this.seen.delete(key)
      this.emit({kind:'noticeError',detail:'Could not deliver an alert. Check notification permissions in System Settings.'})
    })
    const route=()=>{
      this.show()
      if(!notice.test)this.emit({kind:'navigate',action:task?'task':delivery?'delivery':notice.category==='computer'&&!this.remote?'watch':'chat',profile,sid,task})
    }
    n.once('click',()=>{
      if(!live())return
      release()
      route()
    })
    n.once('action',async(_,index)=>{
      const value=choices[index],parent=this.parent()
      if(!value || !decision || !sid || !live() || !parent || parent.isDestroyed())return
      // Keep the command out of Notification Center. Display the reviewed
      // request in a private confirmation sheet before asking for Touch ID.
      try {
        this.reviewing.add(key)
        const review=JSON.parse(decision.review)
        if(review[0]!==decision.id || review[1]!=='approval'||review[2]!==decision.generation)throw Error()
        const details=[review[4],review[5],review[11]].filter(v=>typeof v==='string' && v).join('\n\n')
        if(!details || details.length>1800 || /[\u202a-\u202e\u2066-\u2069]/.test(details))throw Error()
        this.show()
        const label=value==='once'?'Allow once':'Deny'
        const result=await dialog.showMessageBox(parent,{type:'question',message:title,detail:details,buttons:['Cancel',label],cancelId:0,defaultId:0,noLink:true})
        if(result.response!==1)return
        if(!live()||!canAuthenticate())throw Error()
        await systemPreferences.promptTouchID(value==='once'?'allow this request once':'deny this request')
        if(!live()||parent.isDestroyed())throw Error()
        const {id,generation,frame,review:reviewed,rpc,anchor}=decision
        const {receipt}=await this.answers.answer({profile,sid,id,generation,frame,rpc,anchor,review:reviewed,value,type:'approval'})
        if(receipt)this.emit({kind:'noticeAnswer',profile,sid,receipt,id,generation,frame,anchor})
      }catch{
        if(live()&&!parent.isDestroyed()){
          route()
          this.emit({kind:'noticeError',detail:'Check the current request in chat. No decision was confirmed here.'})
        }
      }finally{
        this.reviewing.delete(key)
        if(this.active.get(key)===entry)this.close(key)
      }
    })
    try{n.show()}catch(error){release();this.seen.delete(key);throw error}
  }
}
