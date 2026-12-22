import WS from 'ws'
import type {Hermes} from './gateway'
import type {AccessToken} from '../src/shared/gateways'
import {socketTicket,type AuthenticatedFetch} from './remoteTransport'
import {localTicket} from './gatewayHttp'
import {accessHeaders,isPrivateCleartextHost} from './remoteAuth'
import {proxiedTlsConnection,resolveProxyRule} from './networkProxy'
import {gatewayBinding} from './connection'

type Remote={base:string|URL;authenticatedFetch:AuthenticatedFetch;access?:AccessToken;ssh?:import('./sshGateway').SSHSocket}
import {shellRoute,type ShellHandshake} from '../src/shared/shells'
export type ConnectPlugin<P=ShellHandshake>=(path:string,limit:number,params?:P)=>Promise<WS>
// Plugin streams run on the launch profile, even for a secondary Bot. Only
// main-process services construct a path. Every reconnect needs a fresh ticket.
export function pluginSocket(hermes:Hermes,remote?:()=>Remote):ConnectPlugin<ShellHandshake|{board:string}>{
  return async(path,limit,params)=>{
    if(params && 'board' in params){
      if(path!=='/api/plugins/kanban/events'||!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(params.board))throw Error('Invalid board.')
    }else if(params && (path!==shellRoute||!/^[0-9a-f]{32}$/.test(params.session) ||
      ![params.cols,params.rows,params.since].every(v=>Number.isSafeInteger(v)&&v>=0))) throw Error('Invalid connection.')
    if(!/^\/api\/plugins\/[a-z0-9-]+\/[a-z0-9/_-]+$/.test(path))throw Error('Unknown service.')
    let url:URL,ticket:string,headers:Record<string,string>={}
    const ssh=remote?.().ssh
    if(ssh){
      url=new URL('http://127.0.0.1')
      ticket=''
    }else if(remote){
      const session=remote()
      url=new URL(session.base)
      const allowedProtocol=url.protocol==='https:'||(url.protocol==='http:'&&isPrivateCleartextHost(url.hostname))
      if(!allowedProtocol||url.search||url.hash||url.username||url.password)throw Error('Choose a secure gateway.')
      ticket=await socketTicket(session.authenticatedFetch)
      headers=accessHeaders(session.access)
    }else{
      const client=hermes.client('default')
      if(!gatewayBinding.has(client))await client.request('plugins.list',{},20000)
      const owner=gatewayBinding.get(client)
      if(!owner)throw Error('Connect to this gateway first.')
      ticket=await localTicket('default',owner,'native-http')
      if(owner!==gatewayBinding.get(client)||hermes.client('default')!==client)throw Error('The gateway changed.')
      headers['x-hermes-gateway-ticket']=ticket
      url=new URL(owner.origin)
    }
    url.protocol=url.protocol==='https:'?'wss:':'ws:'
    url.pathname=url.pathname.replace(/\/+$/,'')+path
    if(params && 'board' in params)url.searchParams.set('board',params.board)
    else if(params) {
      const {session,cols,rows,since}=params
      url.search=new URLSearchParams({session,cols:String(cols),rows:String(rows),since:String(since)}).toString()
    }
    if(ssh)return ssh(url.pathname+url.search,limit)
    const proxyRule=url.protocol==='wss:'?await resolveProxyRule(url.origin+url.pathname):undefined
    if(remote)url.searchParams.set('ticket',ticket)
    const createConnection=proxyRule?proxiedTlsConnection(url.href,undefined,proxyRule):undefined
    const socket=new WS(url.href,{headers,...(createConnection?{createConnection}:{}),followRedirects:false,handshakeTimeout:20_000,maxPayload:limit,perMessageDeflate:false})
    // Socket errors can contain the request URL. Callers report only a fixed
    // error and never send socket details to the renderer.
    socket.on('error',()=>{})
    return socket
  }
}
