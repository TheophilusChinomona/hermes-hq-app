import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {InboxListResult} from '../vendor/hermes/gateway-contract.generated'
import {Profiles} from './profiles'
import { inboxPage } from '../src/shared/inbox'
import {safePresence,type GatewayPresence,type GatewayMarker} from '../src/shared/gateways'

/** The combined directory receives display labels, counts and a chat identifier.
 * No account tokens, prompt contents, preview text or file grants travel with it. */
type AgentDirectory = { roster(input: {}): Promise<import('../src/shared/types').Bot[]>; close(): void }
export class DirectoryReader{
  private clients=new Map<string,GatewayClient>()
  private flight?: Promise<GatewayPresence>
  private idle?:ReturnType<typeof setTimeout>
  private disposed=false
  private last?:GatewayPresence
  constructor(private create:(profile:string)=>GatewayClient,
    private markers?: ReadonlyMap<string, GatewayMarker>,
    private openClaw?: () => AgentDirectory) {}
  private client(profile:string){
    if(this.disposed)throw Error('Gateway changed.')
    const old=this.clients.get(profile)
    if(old)return old
    const c=this.create(profile)
    this.clients.set(profile,c)
    c.start()
    c.drain()
    return c
  }
  private async rows():Promise<GatewayPresence>{
    const profiles=new Profiles(()=>this.client('default'))
    // A directory read has no UI owner for incoming chat events or approvals.
    const claw = this.openClaw?.()
    this.current = claw
    const rows = claw ? await claw.roster({}).finally(() => claw.close()) : await profiles.list()
    const bots=rows.filter(b=>!b.hidden).map(b=>{
      const mark=this.markers?.get(b.id)
      const unread=mark && mark.mutedUntil<=Date.now() && (mark.unread || b.lastActive>mark.through+1000)
      return {profile:b.id,name:b.name,working:false,unread:unread?1:0}
    })
    // An opted-in, closed window needs just the roster. Don't open a client
    // for every profile or fetch any job previews during a background check.
    if(this.markers || claw)return safePresence({state:'online',bots})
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
  read(){
    clearTimeout(this.idle)
    this.idle=setTimeout(()=>this.reset(),90000)
    this.flight??=this.rows().then(rows=>this.last=rows).catch(()=>{
      this.reset()
      return {state:'offline' as const,bots:this.last?.bots??[]}
    }).finally(()=>{this.flight=undefined})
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
