import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {InboxListResult} from '../vendor/hermes/gateway-contract.generated'
import type { Bot } from '../src/shared/types'
import { quietPreview } from '../src/shared/chatPreview'
import {Profiles} from './profiles'
import { inboxPage } from '../src/shared/inbox'
import {safePresence,type GatewayPresence,type GatewayMarker} from '../src/shared/gateways'

/** The combined directory receives display labels, Bot photos, counts and a chat identifier.
 * No account tokens, prompt contents, preview text or file grants travel with it. */
type AgentDirectory = { roster(input: {}): Promise<Bot[]>; photo?(profile: string): Promise<unknown>; close(): void }
export class DirectoryReader{
  private clients=new Map<string,GatewayClient>()
  private roster?: Promise<GatewayPresence>
  private flight?: Promise<GatewayPresence>
  private idle?:ReturnType<typeof setTimeout>
  private disposed=false
  constructor(private create:(profile:string)=>GatewayClient,
    private markers?: ReadonlyMap<string, GatewayMarker>,
    private openClaw?: () => AgentDirectory,
    private sleeping: () => boolean = () => false,
    private changes?: {offline():void; reconnected():void; listing?():(names:string[])=>void},
    private photos?: (rows: Bot[], load: (profile: string) => Promise<unknown>) => Promise<Map<string, string>>) {}
  private client(profile:string){
    if(this.disposed || this.sleeping())throw Error('Gateway changed.')
    const old=this.clients.get(profile)
    if(old)return old
    const c=this.create(profile)
    this.clients.set(profile,c)
    let lost = false
    c.on?.('exit', () => {
      if (this.disposed || this.clients.get(profile) !== c) return
      lost = true
      this.changes?.offline()
    })
    c.on?.('event', event => {
      if (lost && !this.disposed && this.clients.get(profile) === c && event.type === 'gateway.ready') {
        lost = false
        this.changes?.reconnected()
      }
    })
    c.start()
    c.drain()
    return c
  }
  private async rows():Promise<GatewayPresence>{
    const profiles=new Profiles(()=>this.client('default'),undefined,()=>this.changes?.listing?.())
    // A directory read has no UI owner for incoming chat events or approvals.
    const claw = this.openClaw?.()
    this.current = claw
    let shown: Bot[], pictures: Map<string, string> | undefined
    try {
      shown = (claw ? await claw.roster({}) : await profiles.list()).filter(b=>!b.hidden)
      pictures = await this.photos?.(shown, async profile => claw ? claw.photo?.(profile)
        : this.client('default').request('profiles.get_asset', {name:profile, asset:'avatar'}))
    } finally {
      claw?.close()
      if (claw && this.current === claw) this.current = undefined
    }
    const bots=shown.map(b=>{
      const mark=this.markers?.get(b.id)
      const preview = profiles.rows.get(b.id)?.canonical_session?.preview
      const unread=mark && mark.mutedUntil<=Date.now() &&
        (mark.unread || b.lastActive>mark.through+1000 && !(preview && quietPreview(preview)))
      return {profile:b.id,name:b.name,working:false,unread:unread?1:0,face:{...b,image:pictures?.get(b.id)}}
    })
    return safePresence({state:'online',bots},true)
  }
  private async withInbox(roster:GatewayPresence):Promise<GatewayPresence>{
    if(roster.state!=='online')return roster
    const bots=roster.bots.map(bot=>({...bot}))
    const queue=[...bots]
    await Promise.all([0,1,2].map(async()=>{
      while(queue.length && !this.disposed) {
        const bot=queue.shift()!
        try {
          const result=await this.client(bot.profile).request<InboxListResult>('inbox.list',{limit:40})
          const inbox = inboxPage(result,bot.profile)
          bot.unread=inbox.unread_count
          bot.working=inbox.items.some(item=>item.running)
        } catch { /* A legacy gateway can have a roster without an Inbox. */ }
      }
    }))
    return safePresence({state:'online',bots})
  }
  read(rosterOnly=false){
    if(this.disposed || this.sleeping()){
      this.reset()
      return Promise.resolve({state:'offline' as const,bots:[]})
    }
    clearTimeout(this.idle)
    // A broker owns the lifetime explicitly. Legacy standalone readers retain
    // their idle cap; a broker connection must keep reporting transport loss.
    if (!this.changes) this.idle=setTimeout(()=>this.reset(),90000)
    if(!rosterOnly && this.flight)return this.flight
    // All Gateways can share the roster with the picker. Only All Gateways
    // needs to wait for per-profile inboxes, and it enriches its own copy.
    this.roster??=this.rows().catch(()=>{
      this.reset()
      return {state:'offline' as const,bots:[]}
    }).finally(()=>{this.roster=undefined})
    if(rosterOnly || this.markers || this.openClaw)return this.roster
    this.flight=this.roster.then(rows=>this.withInbox(rows))
      .finally(()=>{this.flight=undefined})
    return this.flight
  }
  private current?: AgentDirectory
  private reset(){
    this.current?.close()
    this.current=undefined
    this.clients.forEach(c=>c.kill())
    this.clients.clear()
  }
  close(){
    this.disposed=true
    clearTimeout(this.idle)
    this.reset()
  }
}
