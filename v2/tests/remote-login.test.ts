import test from 'node:test'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import { createRemoteSession, inspectGateway, isRemoteCredentials, signInRemote } from '../electron/remoteAuth'

const base='https://work.example.invalid/secure'
const service={client:'test-identifier',secret:'secret-from-fixture'}
const input={method:'password' as const,username:' alex ',password:'fictional-password',access:service}
const signal=()=>AbortSignal.timeout(6000)
const status={auth_required:true,auth_providers:['staff'],version:'3.0'}
const provider={name:'staff',supports_password:true}
const browser=async()=>assert.fail('Password sign-in should not open a browser')
test('a gateway password is submitted once and only a scoped verified session survives',async t=>{
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.ok(url.startsWith(base+'/'))
    assert.equal(init.redirect,'manual')
    const h=new Headers(init.headers)
    assert.equal(h.get('cf-access-client-id'),service.client)
    assert.equal(h.get('cf-access-client-secret'),service.secret)
    const path=url.slice(base.length)
    calls.push(path)
    if(path==='/api/status')return Response.json(status)
    if(path==='/api/auth/providers')return Response.json({providers:[provider]})
    if(path==='/auth/password-login'){
      assert.deepEqual(JSON.parse(String(init.body)),{username:'alex',password:input.password,provider:'staff'})
      const headers=new Headers()
      headers.append('set-cookie','__Secure-hermes_session_at=first; Secure; HttpOnly; Path=/secure')
      headers.append('set-cookie','hermes_session_rt=ignored; Secure; HttpOnly; Path=/another')
      headers.append('set-cookie','tracking=ignored; Path=/')
      return Response.json({ok:true},{headers})
    }
    if(path==='/api/auth/me'){
      assert.equal(h.get('cookie'),'__Secure-hermes_session_at=first')
      return Response.json({provider:'staff',user_id:12})
    }
    if(path==='/api/accounts'){
      assert.equal(h.get('cookie'),'__Secure-hermes_session_at=first')
      return Response.json({ok:true},{headers:{'set-cookie':'__Secure-hermes_session_at=next; Secure; HttpOnly; Path=/secure'}})
    }
    assert.equal(h.get('cookie'),'__Secure-hermes_session_at=next')
    return Response.json({ok:true})
  })
  const creds=await signInRemote(base,browser,signal(),input)
  assert.ok(isRemoteCredentials(creds))
  assert.doesNotMatch(JSON.stringify(creds),/fictional-password|alex|ignored/)
  assert.equal(creds.nativeDigest,createHash('sha256').update(base+'|alex').digest('hex'))
  assert.equal(creds.userId,'12')
  const changes:string[]=[]
  const client=createRemoteSession(creds,async c=>{changes.push(c.cookies!['__Secure-hermes_session_at'])})
  await Promise.all([client.authenticatedFetch('/api/accounts'),client.authenticatedFetch('/api/check')])
  assert.deepEqual(changes,['next'])
  assert.equal(calls.filter(path=>path==='/auth/password-login').length,1)
  await assert.rejects(client.authenticatedFetch('/../outside'),/Invalid gateway/)
})

test('a proxy challenge, unsupported provider or older gateway never receives a password attempt',async t=>{
  let mode='access'
  const seen:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    seen.push(url)
    assert.equal(init.body,undefined)
    if(mode==='access')return new Response(null,{status:302,headers:{location:'https://studio.cloudflareaccess.com/cdn-cgi/access/login'}})
    return url.endsWith('/api/status')?Response.json(mode==='old'?{version:'1'}:status):Response.json({providers:[]})
  })
  assert.ok((await inspectGateway(base,signal())).protected)
  await assert.rejects(signInRemote(base,browser,signal(),input),/Access/)
  mode='old'
  assert.ok((await inspectGateway(base,signal())).outdated)
  mode='unsupported'
  await assert.rejects(signInRemote(base,browser,signal(),input),/does not offer password/)
  assert.ok(seen.every(url=>url.startsWith(base+'/api/')))
})
test('a refused password or unverified session is never retried, saved or quoted in an error',async t=>{
  let attempts=0
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    if(url.endsWith('status'))return Response.json(status)
    if(url.endsWith('providers'))return Response.json({providers:[provider]})
    if(url.endsWith('password-login')){
      attempts++
      return attempts===1?new Response(input.password,{status:401}):
        Response.json({ok:true},{headers:{'set-cookie':'hermes_session_at=signed; Secure; Path=/'}})
    }
    return Response.json({provider:'other',user_id:'another'})
  })
  await assert.rejects(signInRemote(base,browser,signal(),input),/refused the username or password/)
  assert.equal(attempts,1)
  await assert.rejects(signInRemote(base,browser,signal(),input),/invalid sign-in response/)
  assert.equal(attempts,2)
})

test('discovery uses the same HTTPS destination and browser provider as sign-in', async (t) => {
  let advertised = ['nous']
  let directoryReads = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.body, undefined)
    if (url === base + '/api/status')
      return Response.json({ auth_required: true, auth_providers: advertised, auth_flows: ['native_pkce'] })
    assert.equal(url, base + '/api/auth/providers')
    directoryReads++
    return Response.json({ providers: [
      { name: 'unavailable', display_name: 'Unavailable' },
      { name: 'company', display_name: 'Company' },
      provider,
    ] })
  })
  const onlyNous = await inspectGateway('work.example.invalid/secure/api/status/', signal())
  assert.equal(onlyNous.address, base)
  assert.equal(onlyNous.browser, 'Nous')
  assert.equal(onlyNous.password, false)
  assert.equal(directoryReads, 0)
  advertised = ['company', 'staff']
  const mixed = await inspectGateway(base, signal())
  assert.equal(mixed.browser, 'Company')
  assert.equal(mixed.password, true)
  assert.equal(directoryReads, 1)
})

for (const [address, prefix, path] of [
  ['https://work.example.invalid', '__Host-', '/'],
  [base, '__Secure-', '/secure'],
  ['http://127.0.0.1:9119', '', '/'],
]) {
  test(`basic Webapp sign-in keeps the ${prefix || 'unprefixed'} binding through verification and restore`, async t => {
    const suffix = '_0123456789abcdef'
    const binding = prefix + 'hermes_webapp_signin' + suffix
    const access = prefix + 'hermes_session_at' + suffix
    const attrs = '; HttpOnly; SameSite=Lax; Path=' + path + (prefix ? '; Secure' : '')
    const first = 'a'.repeat(64)
    const next = 'b'.repeat(64)
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      const route = url.slice(address.length)
      if (route === '/api/status') return Response.json({auth_required: true, auth_providers: ['basic']})
      if (route === '/api/auth/providers') return Response.json({providers: [{name: 'basic', supports_password: true}]})
      if (route === '/auth/password-login') {
        const headers = new Headers()
        headers.append('set-cookie', access + '=session' + attrs)
        headers.append('set-cookie', binding + '=' + first + attrs)
        headers.append('set-cookie', binding + '=wrong' + attrs + '; Domain=other.example.invalid')
        headers.append('set-cookie', binding + '=wrong; Secure; Path=/another')
        headers.append('set-cookie', binding + '=wrong; Path=' + path + (prefix ? '' : '; Secure'))
        if (prefix === '__Host-') headers.append('set-cookie', binding + '=wrong; Secure')
        headers.append('set-cookie', 'hermes_webapp_other=ignored' + attrs)
        return Response.json({ok: true}, {headers})
      }
      const verifying = route === '/api/auth/me'
      const sent = new Headers(init.headers).get('cookie')
      if (sent !== access + '=session; ' + binding + '=' + (verifying ? first : next))
        return Response.json({reason: 'signed_out'}, {status: 401})
      return Response.json({provider: 'basic'}, {headers: {'set-cookie': binding + '=' + next + attrs}})
    })
    const creds = await signInRemote(address + '/api/status/', browser, signal(), {...input, access: undefined})
    assert.deepEqual(creds.cookies, {[access]: 'session', [binding]: next})
    const restored = createRemoteSession(creds, async () => {})
    assert.equal((await restored.authenticatedFetch('/api/accounts')).status, 200)
  })
}

test('a refused basic session check gives recovery without suggesting Nous or retrying', async t => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const path = url.slice(base.length)
    calls.push(path)
    if (path === '/api/status') return Response.json({auth_required: true, auth_providers: ['basic']})
    if (path === '/api/auth/providers') return Response.json({providers: [{name: 'basic', supports_password: true}]})
    if (path === '/auth/password-login')
      return Response.json({ok: true}, {headers: {'set-cookie': 'hermes_session_at=session; Secure; Path=/'}})
    return Response.json({reason: 'signed_out'}, {status: 401})
  })
  await assert.rejects(signInRemote(base, browser, signal(), input), {
    message: 'The gateway did not accept this sign-in. Sign in again.',
  })
  assert.deepEqual(calls, ['/api/status', '/api/auth/providers', '/auth/password-login', '/api/auth/me'])
})
