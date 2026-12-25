import { MeasuredSocket } from './measuredSocket'
import type { AccessToken } from '../src/shared/gateways'
import { proxiedTlsConnection, resolveProxyRule } from './networkProxy'
import { accessHeaders, isPrivateCleartextHost } from './remoteAuth'
import { GatewayConfigurationError, type GatewayConnection } from '../vendor/hermes/node/gateway-client'

import type { GuardedRequestInit } from './requestAdmission'
export type AuthenticatedFetch = (path: string, init?: GuardedRequestInit) => Promise<Response>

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
  const allowedProtocol =
    url?.protocol === 'https:' ||
    (url?.protocol === 'http:' && isPrivateCleartextHost(url.hostname))
  if (!url || !allowedProtocol || url.username || url.password || url.search || url.hash)
    throw new GatewayConfigurationError('Use the HTTPS address of the Hermes dashboard.')
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(profile) || (rooms && profile !== 'default'))
    throw new GatewayConfigurationError('Invalid Hermes profile for this connection.')

  const ticket=await socketTicket(authenticatedFetch)
  const wsPath = url.pathname.replace(/\/+$/, '') + '/api/ws'
  const proxyRule =
    url.protocol === 'https:'
      ? await resolveProxyRule('wss://' + url.host + wsPath)
      : undefined
  return dashboardTarget(url,profile,ticket,access,proxyRule)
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
    if (response.redirected || (response.status >= 300 && response.status < 400))
      throw new GatewayConfigurationError('Hermes redirected the connection. Sign in again.')
    throw new Error('Could not start the Hermes connection.')
  }
  const data: unknown = await response.json().catch(() => null)
  const ticket = data && typeof data === 'object' && 'ticket' in data ? data.ticket : undefined
  if (typeof ticket !== 'string' || !ticket.trim() || ticket.length > 8192)
    throw new Error('Hermes did not provide a valid connection ticket.')

  return ticket
}
function dashboardTarget(url:URL,profile:string,ticket:string,access?:AccessToken,proxyRule?:string):GatewayConnection{
  // Never dial a URL supplied in the ticket response or put a bearer in a subprotocol.
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = url.pathname.replace(/\/+$/, '') + '/api/ws'
  url.searchParams.set('profile', profile)
  url.searchParams.set('ticket', ticket)
  const createConnection = proxyRule ? proxiedTlsConnection(url.href, undefined, proxyRule) : undefined
  const useCustomSocket = Boolean(access || createConnection)
  return {
    url: url.href,
    protocols: [],
    profile_id: profile,
    instance_id: 'dashboard',
    dashboardProfile: profile,
    ...(useCustomSocket ? {dashboardSocket:()=>{
      const socket=new MeasuredSocket(url.href,{
        ...(access ? {headers:accessHeaders(access)} : {}),
        ...(createConnection ? {createConnection} : {}),
        followRedirects:false,
        handshakeTimeout:20_000,
      })
      // The client listens for the first error only. A later one must not end the app.
      socket.on('error',()=>{})
      return socket as unknown as WebSocket
    }}:{}),
  }
}
