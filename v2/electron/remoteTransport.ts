import WS from 'ws'
import type { AccessToken } from '../src/shared/gateways'
import { accessHeaders } from './remoteAuth'
import { GatewayConfigurationError, type GatewayConnection } from '../vendor/hermes/node/gateway-client'

export type AuthenticatedFetch = (path: string, init?: RequestInit) => Promise<Response>

// Unlike a local CLI attach, a signed-in Hermes dashboard accepts a short-lived
// ticket in the URL. The access token is only used by the authenticated HTTP
// client. Call again for each socket, including reconnects and room sockets.
export async function remoteAttach(
  base: string | URL,
  profile: string,
  authenticatedFetch: AuthenticatedFetch,
  rooms = false,
  access?: AccessToken,
): Promise<GatewayConnection> {
  const url = URL.parse(base.toString())
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new GatewayConfigurationError('Use the HTTPS address of the Hermes dashboard.')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(profile) || (rooms && profile !== 'default'))
    throw new GatewayConfigurationError('Invalid Hermes profile for this connection.')

  const ticket=await socketTicket(authenticatedFetch)
  return dashboardTarget(url,profile,ticket,access)
}

export async function socketTicket(authenticatedFetch:AuthenticatedFetch){
  const response = await authenticatedFetch('/api/auth/ws-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok || response.redirected) {
    await response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403)
      throw new GatewayConfigurationError('Hermes refused the connection. Sign in again.')
    throw new Error('Could not start the Hermes connection.')
  }
  const data: unknown = await response.json().catch(() => null)
  const ticket = data && typeof data === 'object' && 'ticket' in data ? data.ticket : undefined
  if (typeof ticket !== 'string' || !ticket.trim() || ticket.length > 8192)
    throw new Error('Hermes did not provide a valid connection ticket.')

  return ticket
}
function dashboardTarget(url:URL,profile:string,ticket:string,access?:AccessToken):GatewayConnection{
  // Never dial a URL supplied in the ticket response or put a bearer in a subprotocol.
  url.protocol = 'wss:'
  url.pathname = url.pathname.replace(/\/+$/, '') + '/api/ws'
  url.searchParams.set('profile', profile)
  url.searchParams.set('ticket', ticket)
  return {
    url: url.href,
    protocols: [],
    profile_id: profile,
    instance_id: 'dashboard',
    dashboardProfile: profile,
    ...(access ? {dashboardSocket:()=>{
      const socket=new WS(url.href,{headers:accessHeaders(access),followRedirects:false,handshakeTimeout:20_000})
      return socket as unknown as WebSocket
    }}:{}),
  }
}
