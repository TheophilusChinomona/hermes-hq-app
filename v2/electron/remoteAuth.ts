// The main process owns the browser handoff, the loopback response and the bearer pair.
// No sign-in URL, response body, token or network error goes to the renderer.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import type { AccessToken,GatewayLogin,SignInOptions } from '../src/shared/gateways'

export interface RemoteCredentials {
  base: string
  userId: string
  nativeDigest?:string
  /** Read once from a pre-release save, then drop on the next vault write. */
  username?:string
  accessToken: string
  refreshToken: string
  expiresAt: number
  obtainedAt: number
  provider?:string
  access?:AccessToken
  cookies?:Record<string,string>
}

const invalidAddress = 'Enter the HTTPS address of your Hermes gateway, including its port.'
const rejected = 'The gateway did not accept this sign-in. Sign in with the Nous account used to set it up.'
const invalidResponse = 'The gateway returned an invalid sign-in response.'
const cancelled = 'Sign-in cancelled.'
const now = () => Date.now() / 1000

export function normalizeGateway(address: string): string {
  const raw = typeof address === 'string' ? address.trim() : ''
  const value = raw.replace(/^https:\/\//i, '')
  if (
    !value ||
    value.length > 2048 ||
    value.startsWith('/') ||
    /^[^/]+:(?:$|\/)/.test(value) ||
    /[\s\\?#@\x00-\x1f\x7f]|:\/\/|%(?:2e|2f|5c)|(?:^|\/)\.{1,2}(?:\/|$)/i.test(value)
  )
    throw new Error(invalidAddress)
  const url = URL.parse('https://' + value)
  if (!url || !url.hostname || url.port === '0' || url.username || url.password)
    throw new Error(invalidAddress)
  return url.origin + url.pathname.replace(/(?:\/api\/status)?\/*$/, '')
}

function validToken(token: unknown): token is string {
  return typeof token === 'string' && /^[\x21-\x7e]{1,65536}$/.test(token)
}

function validAccess(value:AccessToken) {
  return !!value && validToken(value.client) && value.client.length<=512 && validToken(value.secret) && value.secret.length<=8192
}
export function accessHeaders(access?:AccessToken):Record<string,string> {
  if(!access)return {}
  if(!validAccess(access))throw Error('Enter the client ID and secret from your Access administrator.')
  return {'CF-Access-Client-Id':access.client,'CF-Access-Client-Secret':access.secret}
}
const providerName=(value:unknown):value is string=>typeof value==='string' && /^[a-zA-Z0-9._-]{1,128}$/.test(value)
const allowedCookie=/^(?:__Host-|__Secure-)?hermes_session_(?:at|rt|provider)(?:_[\w-]+)?$/
function validCookies(cookies:Record<string,string>){
  const keys=Object.keys(cookies)
  return keys.length<=9 && keys.some(k=>/hermes_session_at(?:_|$)/.test(k)) &&
    keys.every(k=>allowedCookie.test(k) && validToken(cookies[k]) && !/[;,]/.test(cookies[k]))
}
// The cookie jar is private to one verified account. It is never installed in
// Chromium or sent on navigation, and accepts only Hermes's session cookies.
function rotatedCookies(response:Response,base:string,previous:Record<string,string>={}){
  const next={...previous}
  const prefix=new URL(base).pathname
  for(const line of response.headers.getSetCookie()){
    const [pair,...attributes]=line.split(';').map(s=>s.trim())
    const eq=pair.indexOf('=')
    const name=pair.slice(0,eq)
    if(eq<1 || !allowedCookie.test(name)) continue
    const path=attributes.find(a=>/^path=/i.test(a))?.slice(5)??'/'
    if(attributes.some(a=>/^domain=/i.test(a)) || !path.startsWith('/') ||
       (path!=='/' && prefix!==path && !prefix.startsWith(path.replace(/\/$/,'')+'/')))continue
    const value=pair.slice(eq+1)
    if(!value || attributes.some(a=>/^max-age=-?0+$/i.test(a)))delete next[name]
    else next[name]=value
  }
  return next
}
function cookieHeader(cookies:Record<string,string>){
  if(!validCookies(cookies))throw Error('The gateway session expired. Sign in again.')
  return Object.entries(cookies).map(([key,value])=>key+'='+value).join('; ')
}
export function isRemoteCredentials(value: unknown): value is RemoteCredentials {
  if (!value || typeof value !== 'object') return false
  const c = value as Partial<RemoteCredentials>
  try {
    return (
      typeof c.base === 'string' &&
      normalizeGateway(c.base) === c.base &&
      typeof c.userId === 'string' &&
      !!c.userId.trim() &&
      !/[\r\n]/.test(c.userId) &&
      (c.nativeDigest===undefined||typeof c.nativeDigest==='string'&&/^[a-f0-9]{64}$/.test(c.nativeDigest)) &&
      (c.username===undefined||typeof c.username==='string'&&c.username.length<=512&&!!c.username.trim()&&!/[\r\n]/.test(c.username)) &&
      (c.provider===undefined || providerName(c.provider)) &&
      (c.access===undefined || validAccess(c.access)) &&
      (c.cookies!==undefined ? c.accessToken==='' && c.refreshToken==='' && validCookies(c.cookies) :
      validToken(c.accessToken) && validToken(c.refreshToken)) &&
      typeof c.expiresAt === 'number' &&
      Number.isFinite(c.expiresAt) &&
      c.expiresAt >= 0 &&
      typeof c.obtainedAt === 'number' &&
      Number.isFinite(c.obtainedAt) &&
      c.obtainedAt >= 0
    )
  } catch {
    return false
  }
}

function endpoint(base: string, path: string) {
  const url = URL.parse(base + path)
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[\\#\x00-\x1f\x7f]/.test(path) ||
    !url ||
    !url.href.startsWith(base + '/')
  )
    throw new Error('Invalid gateway request.')
  return url.href
}

const standardTime = 20_000
// Sign-in steps and calls without a limit of their own get the standard one.
// `budgeted` means the caller's signal already limits the reply and its body.
async function request(url: string, init: RequestInit = {}, bearer?: string, access?:AccessToken, budgeted=false): Promise<Response> {
  const service=accessHeaders(access)
  const timeout = budgeted ? undefined : AbortSignal.timeout(standardTime)
  const signal = timeout && init.signal ? AbortSignal.any([init.signal, timeout]) : timeout ?? init.signal
  try {
    const headers = new Headers(init.headers)
    if (!headers.has('accept')) headers.set('accept', 'application/json')
    for (const [key,value] of Object.entries(service)) headers.set(key,value)
    if (bearer) headers.set('authorization', 'Bearer ' + bearer)
    return await fetch(url, { ...init, headers, signal, credentials: 'omit', redirect: 'manual' })
  } catch {
    const timedOut = timeout?.aborted || init.signal?.reason instanceof Error && init.signal.reason.name === 'TimeoutError'
    if (init.signal?.aborted && !timedOut) throw new Error(cancelled)
    if (timedOut) throw new Error('The gateway took too long to respond. Try again.')
    throw new Error('Couldn’t reach the HTTPS gateway. Check its address, port and network connection.')
  }
}

// Cap the status, exchange and verification replies. Errors from a proxy can
// include the original request, so neither raw text nor parse failures escape.
async function object(response: Response): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader()
  if (reader) {
    try {
      const chunks: Uint8Array[] = []
      let length = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > 1024 * 1024) {
          await reader.cancel()
          throw new Error(invalidResponse)
        }
        chunks.push(value)
      }
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
        return parsed as Record<string, unknown>
    } catch {
      throw new Error(invalidResponse)
    }
  }
  throw new Error(invalidResponse)
}

function checkStatus(response: Response) {
  if (response.ok) return
  void response.body?.cancel().catch(() => {})
  if (response.status === 429) throw new Error('Too many sign-in attempts. Wait a minute and try again.')
  if ([400, 401, 403].includes(response.status)) throw new Error(rejected)
  throw new Error('The gateway couldn’t complete sign-in. Check the HTTPS address and try again.')
}

async function exchange(
  base: string,
  grant: { code: string; code_verifier: string } | { refresh_token: string; provider: string },
  signal?: AbortSignal,
  retry = true,
  provider='nous',
  access?:AccessToken,
): Promise<RemoteCredentials> {
  const refresh = 'refresh_token' in grant
  const response = await request(base + (refresh ? '/auth/native/refresh' : '/auth/native/token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(grant),
    signal,
  },undefined,access)
  if (refresh && retry && response.status === 503) {
    const pending = await object(response)
    const wait = Number(response.headers.get('retry-after') ?? pending.retry_after ?? 2)
    if (pending.error === 'refresh_pending' && Number.isFinite(wait) && wait >= 0 && wait <= 10) {
      await delay(wait * 1000)
      return exchange(base, grant, signal, false,provider,access)
    }
  }
  checkStatus(response)
  const body = await object(response)
  const credentials = {
    base,
    userId: typeof body.user_id === 'number' ? String(body.user_id) : body.user_id,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: typeof body.expires_at === 'number' ? body.expires_at : 0,
    obtainedAt: now(),
    ...(provider==='nous'?{}:{provider}),
    ...(access?{access}:{}),
  }
  if (body.provider !== provider || !isRemoteCredentials(credentials)) throw new Error(invalidResponse)
  return credentials
}

type OpenBrowser = (url: string) => Promise<void>

// Never use a shared scheme or a fixed port. Only this attempt's state and
// verifier can complete the handoff from the system browser.
function authorize(base: string, verifier: string, openBrowser: OpenBrowser, signal: AbortSignal,provider='nous') {
  return browserAuthorization(verifier,signal,({challenge,redirect,state})=>{
    const params=new URLSearchParams({provider,code_challenge:challenge,code_challenge_method:'S256',redirect_uri:redirect,state})
    return openBrowser(base+'/auth/native/authorize?'+params.toString())
  })
}
export function browserAuthorization(verifier:string,signal:AbortSignal,launch:(request:{challenge:string;redirect:string;state:string})=>Promise<void>){
  const state = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  return new Promise<string>((resolve, reject) => {
    let origin = ''
    let settled = false
    const server = createServer({ maxHeaderSize: 8192, headersTimeout: 10000 }, (req, res) => {
      const url = URL.parse(req.url || '', origin)
      const params = url?.searchParams
      if (
        !url ||
        url.origin !== origin ||
        req.headers.host !== url.host ||
        req.method !== 'GET' ||
        url.pathname !== '/callback' ||
        !params ||
        (!params.has('code') && !params.has('error'))
      ) {
        res.writeHead(404, { Connection: 'close' }).end()
        return
      }
      const got = Buffer.from(params.get('state') ?? '')
      const code = params.get('code')
      const valid =
        params.getAll('state').length === 1 &&
        got.length === state.length &&
        timingSafeEqual(got, Buffer.from(state)) &&
        params.getAll('code').length === 1 &&
        !!code &&
        !params.has('error')
      res.writeHead(valid ? 200 : 400, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'",
        Connection: 'close',
      })
      res.end(
        valid
          ? 'Return to HQ to finish connecting. You can close this tab.'
          : 'Sign-in failed. Return to HQ and try again.',
      )
      if (valid) finish(code)
      else finish(undefined, 'Nous couldn’t confirm the sign-in. Return to HQ and try again.')
    })
    server.maxConnections = 8
    server.setTimeout(10000)
    const timer = setTimeout(() => finish(undefined, 'Sign-in timed out. Try again.'), 600_000)
    const abort = () => finish(undefined, cancelled)
    function finish(code?: string, message?: string) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      server.close()
      server.closeAllConnections()
      if (code) resolve(code)
      else reject(new Error(message))
    }
    server.once('error', () => finish(undefined, 'Couldn’t start the local sign-in callback. Try again.'))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) return abort()
    server.listen({ host: '127.0.0.1', port: 0, signal }, async () => {
      const bound = server.address()
      if (signal.aborted || !bound || typeof bound === 'string') return abort()
      origin = 'http://127.0.0.1:' + bound.port
      try {
        await launch({challenge,redirect:origin+'/callback',state})
      } catch {
        finish(undefined, 'Couldn’t open the sign-in page. Check your default browser and try again.')
      }
    })
  })
}

const challenged='Cloudflare Access protects this gateway. Enter the service token for this address.'
function hasChallenge(r:Response){
  const url=URL.parse(r.headers.get('location')??'')
  return !!r.headers.get('cf-mitigated') || !!url && (url.hostname.endsWith('.cloudflareaccess.com') || url.pathname.includes('/cdn-cgi/access/login')) ||
    [401,403].includes(r.status) && !!r.headers.get('cf-ray')
}
type Provider={name:string;display_name?:string;supports_password?:boolean}
async function providers(base:string, signal:AbortSignal,access?:AccessToken){
  const response=await request(base+'/api/auth/providers',{signal},undefined,access)
  if(response.status===404) {
    void response.body?.cancel()
    throw Error('This version of Hermes needs an update before sign-in. Update the gateway and try again.')
  }
  checkStatus(response)
  const data=await object(response)
  return (Array.isArray(data.providers)?data.providers:[]).filter((item):item is Provider=>!!item && providerName(item.name))
}
async function statusOf(base:string, signal:AbortSignal,access?:AccessToken){
  if(signal.aborted)throw Error(cancelled)
  const response=await request(base+'/api/status',{signal},undefined,access)
  if(hasChallenge(response)){
    void response.body?.cancel()
    throw Error(challenged)
  }
  if(response.status!==200){
    void response.body?.cancel()
    throw Error('No Hermes gateway found at this address. Check the HTTPS address and port.')
  }
  return object(response)
}
export async function inspectGateway(address:string,signal:AbortSignal,access?:AccessToken):Promise<SignInOptions>{
  const base=normalizeGateway(address)
  try {
    const s=await statusOf(base,signal,access)
    const version=typeof s.version==='string'?s.version.slice(0,48):undefined
    const native=Array.isArray(s.auth_flows) && s.auth_flows.includes('native_pkce')
    const summary = { address: base, version, protected: false }
    if (!('auth_required' in s)) return {...summary,password:false,outdated:true}
    const advertised = Array.isArray(s.auth_providers) ? s.auth_providers : []
    // Nous-only gateways already publish everything needed for the browser
    // handoff. They may not expose the separate provider directory.
    const nous = native && advertised.includes('nous')
    if (nous && advertised.length === 1) return {...summary,password:false,outdated:false,browser:'Nous'}
    const ways=await providers(base,signal,access)
    const browser=ways.find(w=>!w.supports_password && advertised.includes(w.name))
    const password=ways.some(w=>w.supports_password===true)
    const label = nous ? 'Nous' : native && browser ? String(browser.display_name||browser.name).slice(0,80) : undefined
    return {...summary,password,outdated:!password && !label,browser:label}
  } catch(e) {
    if(e instanceof Error && e.message===challenged)return {address:base,protected:true,password:false,outdated:false}
    throw e
  }
}

async function passwordLogin(base:string,signal:AbortSignal,input:Partial<GatewayLogin>) {
  const {username,password,access}=input
  if(typeof username!=='string' || !username.trim() || username.length>512 || typeof password!=='string' || !password || password.length>8192)
    throw Error('Enter your gateway username and password.')
  const provider=(await providers(base,signal,access)).find(p=>p.supports_password===true)?.name
  if(!provider)throw Error('This gateway does not offer password sign-in.')
  const result=await request(base+'/auth/password-login',{method:'POST',signal,headers:{'content-type':'application/json'},
    body:JSON.stringify({provider,username:username.trim(),password})},undefined,access)
  if([400,401,403].includes(result.status)){
    void result.body?.cancel()
    throw Error('The gateway refused the username or password. Check both and try again.')
  }
  checkStatus(result)
  const answer=await object(result)
  if(answer.ok===false)throw Error('The gateway refused the sign-in.')
  const cookies=rotatedCookies(result,base)
  const check=await request(base+'/api/auth/me',{signal,headers:{cookie:cookieHeader(cookies)}},undefined,access)
  checkStatus(check)
  const verified=await object(check)
  if(verified.provider && verified.provider!==provider)throw Error(invalidResponse)
  const nativeDigest=createHash('sha256').update(base+'|'+username.trim()).digest('hex')
  const credentials={base,provider,nativeDigest,userId:String(verified.user_id??''),obtainedAt:now(),expiresAt:0,
    accessToken:'',refreshToken:'',cookies:rotatedCookies(check,base,cookies),...(access?{access}:{})}
  if(!isRemoteCredentials(credentials) || !['string','number'].includes(typeof verified.user_id))throw Error(invalidResponse)
  if(signal.aborted)throw Error(cancelled)
  return credentials
}
export async function signInRemote(
  address: string,
  openBrowser: OpenBrowser,
  signal: AbortSignal,
  input:Partial<GatewayLogin>={},
): Promise<RemoteCredentials> {
  const base = normalizeGateway(address)
  const {access}=input
  const status=await statusOf(base,signal,access)
  if (input.method==='password') {
    if(!('auth_required' in status))throw Error('Check that this address is a Hermes gateway.')
    return passwordLogin(base,signal,input)
  }
  if (!('auth_required' in status) || !Array.isArray(status.auth_providers) ||
      !Array.isArray(status.auth_flows) || !status.auth_flows.includes('native_pkce'))
    throw Error('This gateway doesn’t offer Nous sign-in to desktop apps. Check sign-in options or update Hermes.')
  const provider=status.auth_providers.includes('nous')?'nous':
    (await providers(base,signal,access)).find(p=>p.supports_password!==true && status.auth_providers instanceof Array && status.auth_providers.includes(p.name))?.name
  if(!provider)throw Error('Choose password sign-in for this gateway.')
  const verifier = randomBytes(64).toString('base64url')
  const code = await authorize(base, verifier, openBrowser, signal,provider)
  let credentials = await exchange(base,{ code, code_verifier: verifier },signal,true,provider,access)
  const session = createRemoteSession(credentials, async (updated) => { credentials = updated })
  const check = await session.authenticatedFetch('/api/auth/me', { signal: AbortSignal.any([signal, AbortSignal.timeout(standardTime)]) })
  checkStatus(check)
  const me=await object(check)
  if(me.user_id!=null && String(me.user_id)!==credentials.userId)throw Error(invalidResponse)
  if (signal.aborted) throw new Error(cancelled)
  return credentials
}

export function createRemoteSession(
  credentials: RemoteCredentials,
  onRotate: (credentials: RemoteCredentials) => Promise<void>,
  lifetime?: AbortSignal,
) {
  if (!isRemoteCredentials(credentials)) throw new Error('Sign in to this gateway again.')
  let current = { ...credentials }
  let rotation: Promise<void> | undefined
  const checkLifetime = () => {
    if (lifetime?.aborted) throw Error('The sign-in changed. Reconnect.')
  }
  async function renew(sent: RemoteCredentials) {
    if (rotation) return rotation
    if (current !== sent) return
    // All profiles of one gateway must share this flight. A refresh token is
    // rotated on use and sending it twice can end the entire session.
    rotation = (async () => {
      const provider=sent.provider??'nous'
      const next = await exchange(sent.base,{provider,refresh_token:sent.refreshToken},lifetime,true,provider,sent.access)
      if (next.userId !== sent.userId) throw new Error(rejected)
      try {
        await onRotate({ ...next })
        current = next
      } catch {
        throw new Error('Couldn’t save your renewed sign-in. Reconnect to this gateway.')
      }
    })().finally(() => {
      rotation = undefined
    })
    return rotation
  }

  let cookieFlight:Promise<unknown>=Promise.resolve()
  async function usingCookie(url:string,init:RequestInit,budgeted:boolean) {
    if(init.signal?.aborted) throw Error(cancelled)
    const headers=new Headers(init.headers)
    const sent=current.cookies!
    headers.set('cookie',cookieHeader(sent))
    const result=await request(url,{...init,headers},undefined,current.access,budgeted)
    // A slow reply can arrive after a later request renewed the session.
    if(current.cookies!==sent)return result
    const cookies=rotatedCookies(result,current.base,current.cookies)
    if (result.ok && JSON.stringify(cookies)!==JSON.stringify(current.cookies)) {
      if(!validCookies(cookies)) throw Error('Sign in again to refresh your session.')
      const next={...current,cookies}
      await onRotate(next)
      current=next
    }
    return result
  }
  async function authenticatedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    checkLifetime()
    const url = endpoint(current.base, path)
    const budgeted = !!init.signal
    if (lifetime) init = { ...init, signal: init.signal ? AbortSignal.any([init.signal, lifetime]) : lifetime }
    if (init.signal?.aborted) throw new Error(cancelled)
    if(current.cookies) {
      const turn=cookieFlight
      const task=turn.then(()=>usingCookie(url,init,budgeted))
      // Replies renew the cookie in turn, but a long one must not hold up the rest.
      cookieFlight=turn.then(()=>Promise.race([task.catch(()=>{}),new Promise(next=>setTimeout(next,standardTime).unref())]))
      return task
    }
    const tokenLifetime = current.expiresAt - current.obtainedAt
    if (rotation) await rotation
    else if (current.expiresAt > 0 && now() >= current.expiresAt - Math.max(0, Math.min(60, tokenLifetime / 2)))
      await renew(current)
    checkLifetime()
    const sent = current
    const result = await request(url, init, sent.accessToken,sent.access,budgeted)
    if (result.status !== 401 || init.body instanceof ReadableStream) return result
    await result.body?.cancel().catch(() => {})
    if (init.signal?.aborted) throw new Error(cancelled)
    await renew(sent)
    checkLifetime()
    return request(url, init, current.accessToken,current.access,budgeted)
  }
  return { authenticatedFetch, access:current.access }
}
