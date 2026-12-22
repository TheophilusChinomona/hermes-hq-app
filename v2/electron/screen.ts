import { createHash } from 'node:crypto'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { GatewayEvent } from '../vendor/hermes/gateway-events'
import type {
  DisplayLease,
  DisplayObserveResult,
  DisplayLeaseResult,
  DisplayStatus,
} from '../vendor/hermes/gateway-contract.generated'
import type { ScreenOwner, ScreenPacket } from '../src/shared/types'
import WS from 'ws'
import type {AccessToken} from '../src/shared/gateways'
import {accessHeaders,isPrivateCleartextHost} from './remoteAuth'
import {proxiedTlsConnection,resolveProxyRule} from './networkProxy'
import { gatewayOrigin } from './connection'

export function displayUrl(origin: string | undefined, path: string, ticket: string) {
  if (!origin || path !== '/api/display/ws' || !ticket)
    throw new Error('Hermes did not return a display connection.')
  const url = new URL(path, origin)
  if (!['ws:', 'wss:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw new Error('This computer is not available locally.')
  url.username = ''
  url.password = ''
  url.searchParams.set('display_ticket', ticket)
  return url
}

type RemoteDisplay={base:URL|string;access?:AccessToken;ssh?:import('./sshGateway').SSHSocket}
export function displayRemoteUrl(base:string|URL,path:string,ticket:string) {
  const url=new URL(base)
  const allowedProtocol=url.protocol==='https:'||(url.protocol==='http:'&&isPrivateCleartextHost(url.hostname))
  if(!allowedProtocol||url.username||url.password||url.search||url.hash||
    path!=='/api/display/ws'||typeof ticket!=='string'||!ticket.trim()||ticket.length>8192)
    throw Error('This gateway can’t open a protected display.')
  url.protocol=url.protocol==='https:'?'wss:':'ws:'
  url.pathname=url.pathname.replace(/\/+$/,'')+path
  url.searchParams.set('display_ticket',ticket)
  return url
}
// noVNC still needs to negotiate and request frames while watching. Input
// generated before a control change must not be delivered after it.
export function isViewerInput(bytes:ArrayBuffer){
  return [4,5,6,250,251,255].includes(new Uint8Array(bytes)[0])
}

export function leaseOwner(lease: DisplayLease | undefined, viewer: string): ScreenOwner {
  if (lease?.holder === 'agent') return 'bot'
  const hash = createHash('sha256').update(viewer).digest('hex').slice(0, 12)
  return viewer && lease?.holder === 'human' && lease.viewer_hash === hash ? 'you' : 'another'
}

type Feed = {
  id: string
  profile: string
  client: GatewayClient
  socket?: WebSocket
  viewer?: string
  owner: ScreenOwner
  epoch: number
  releaseListeners?: () => void
  changing?: boolean
  mac?: boolean
}

// The one-use ticket, RPC socket, and lease capability never leave the main
// process. The sandbox receives only RFB bytes tagged with the open view's id.
export class Screens {
  private active?: Feed
  private viewers = new WeakMap<GatewayClient, Map<string, string>>()
  constructor(private emit: (packet: ScreenPacket) => void,private remote?:()=>RemoteDisplay) {}
  async open(client: GatewayClient, profile: string, id: string) {
    if (!/^[\w-]{8,80}$/.test(id)) throw new Error('Invalid screen view.')
    this.close()
    const feed: Feed = { profile, id, client, owner: 'another', epoch: -1 }
    this.active = feed
    try {
      const prior = this.viewers.get(client)?.get(profile)
      const result = await client.request<DisplayObserveResult>(
        'display.observe',
        prior ? { profile, viewer_id: prior } : { profile },
        16000,
      )
      if (this.active !== feed) return
      if (!result.running || !result.viewer_id) throw new Error('Wake the computer first.')
      let known = this.viewers.get(client)
      if (!known) {
        known = new Map()
        this.viewers.set(client, known)
      }
      known.set(profile, result.viewer_id)
      const remote=this.remote?.()
      const url=remote?displayRemoteUrl(remote.ssh?'https://hq-ssh.invalid':remote.base,result.path,result.ticket):displayUrl(gatewayOrigin.get(client),result.path,result.ticket)
      const proxyRule=remote&&!remote.ssh&&url.protocol==='wss:'?await resolveProxyRule(url.origin+url.pathname):undefined
      if(this.active!==feed)return
      const createConnection=proxyRule?proxiedTlsConnection(url.href,undefined,proxyRule):undefined
      const socket=remote?.ssh?await remote.ssh('/api/display/ws?display_ticket='+encodeURIComponent(result.ticket),32*1024*1024,true) as unknown as WebSocket:remote?new WS(url,{headers:accessHeaders(remote.access),...(createConnection?{createConnection}:{}),followRedirects:false,handshakeTimeout:20000,
        maxPayload:32*1024*1024,perMessageDeflate:false}) as unknown as WebSocket:new WS(url,{followRedirects:false,handshakeTimeout:20000,
        maxPayload:32*1024*1024,perMessageDeflate:false}) as unknown as WebSocket
      if(this.active!==feed){socket.close();return}
      socket.binaryType = 'arraybuffer'
      feed.socket = socket
      feed.viewer = result.viewer_id
      feed.mac = result.display === 'This Mac'
      this.owner(feed, result.lease)
      const changed = (event: GatewayEvent) => {
        if (this.active !== feed) return
        if (event.type === 'gateway.reconnecting' || event.type === 'gateway.start_timeout') {
          this.close(id)
          return
        }
        if (event.type !== 'display.lease' && event.type !== 'display.status') return
        const payload = event.payload as { profile_key?: string; running?: boolean; lease?: DisplayLease }
        if (payload?.profile_key !== result.profile_key) return
        if (payload.running === false) {
          this.close(id)
          return
        }
        if (payload.lease) this.owner(feed, payload.lease)
      }
      const disconnected = () => {if(this.active===feed)this.close(id)}
      client.on('event', changed)
      client.on('exit', disconnected)
      feed.releaseListeners = () => {
        client.off('event', changed)
        client.off('exit', disconnected)
      }
      socket.onopen = () => {
        if (this.active === feed) this.emit({ id, kind: 'open' })
      }
      socket.onmessage = (ev) => {
        if (this.active !== feed) return
        if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength > 32 * 1024 * 1024) {
          this.close(id)
          return
        }
        this.emit({ id, kind: 'data', data: ev.data })
      }
      socket.onerror = socket.onclose = disconnected
    } catch (err) {
      if (this.active === feed) this.active = undefined
      if (err instanceof Error && !/ws:|wss:|ticket|viewer_id|https?:/i.test(err.message)) throw err
      throw new Error('Couldn’t open the computer. Refresh its status and try again.')
    }
  }
  private owner(feed: Feed, lease: DisplayLease) {
    if(this.active!==feed||!feed.viewer)return
    if(!lease||!Number.isSafeInteger(lease.epoch)||lease.epoch<0){this.close(feed.id);return}
    if(lease.epoch<feed.epoch)return
    feed.epoch = lease.epoch
    feed.owner = leaseOwner(lease, feed.viewer)
    this.emit({ kind: 'owner', id: feed.id, owner: feed.owner, mac: feed.mac, epoch: feed.epoch })
  }
  async control(id: string, take: boolean, force = false) {
    const feed = this.active
    if (!feed || feed.id !== id || !feed.viewer || feed.socket?.readyState !== WS.OPEN)
      throw new Error('Reconnect the screen first.')
    if (feed.changing) throw new Error('A control change is already in progress.')
    feed.changing = true
    const { client, profile, viewer } = feed
    try {
      if (force && (force !== true || take || feed.owner !== 'another'))
        throw Error('Refresh the screen before handing back control.')
      if (take || force) {
        const epoch = feed.epoch
        // A different viewer may have taken the lease since this screen opened.
        const state = await client.request<DisplayStatus>('display.status', { profile }, 8000)
        if (this.active !== feed || !state.running) throw new Error('The display closed.')
        this.owner(feed, state.lease)
        if (force) {
          if (this.active !== feed || feed.owner !== 'another' || feed.epoch !== epoch ||
              state.lease?.epoch !== epoch || state.lease.holder !== 'human')
            throw Error('Control changed. Check the current viewer before trying again.')
        } else if (feed.owner !== 'bot') return feed.owner
      } else if (feed.owner !== 'you') return feed.owner
      const result = await client.request<DisplayLeaseResult>(
        take ? 'display.lease.acquire' : 'display.lease.release',
        force ? {profile, force:true} : { profile, viewer_id: viewer },
        9500,
      )
      if (this.active !== feed) {
        if (leaseOwner(result.lease, viewer) === 'you') this.release(feed)
        throw new Error('The screen closed.')
      }
      this.owner(feed, result.lease)
      return feed.owner
    } finally {
      feed.changing = false
    }
  }
  send(id: string, bytes: ArrayBuffer) {
    const feed = this.active
    if (!feed || id !== feed.id || !(bytes instanceof ArrayBuffer) || bytes.byteLength > 1024 * 1024) return
    if(isViewerInput(bytes)&&(feed.owner!=='you'||feed.changing))return
    if (feed.socket?.readyState === WS.OPEN) feed.socket.send(bytes)
  }
  private release(feed: Feed) {
    if (feed.viewer)
      void feed.client
        .request('display.lease.release', { profile: feed.profile, viewer_id: feed.viewer }, 6000)
        .catch(() => {})
  }
  close(id?: string) {
    const feed = this.active
    if (!feed || (id && feed.id !== id)) return
    this.active = undefined
    feed.releaseListeners?.()
    if (feed.owner === 'you') this.release(feed)
    feed.socket?.close()
    this.emit({ kind: 'close', id: feed.id })
  }
}
