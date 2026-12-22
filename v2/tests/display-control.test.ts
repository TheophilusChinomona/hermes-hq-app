import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { WebSocketServer } from 'ws'
import { gatewayOrigin } from '../electron/connection'
import { setNetworkProxy } from '../electron/networkProxy'
import { displayRemoteUrl, isViewerInput, Screens } from '../electron/screen'
import { displayText, displayKeys, sendChord } from '../src/shared/displayKeys'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

test('display destinations stay on the signed-in service and carry only the display ticket',()=>{
 const base='https://studio.example.invalid:3344/gateway/'
 const path='/api/display/ws'
 assert.equal(displayRemoteUrl(base,path,'a&b').href,'wss://studio.example.invalid:3344/gateway/api/display/ws?display_ticket=a%26b')
 for(const [priv,expected] of [
  ['http://192.168.1.50:9119','ws://192.168.1.50:9119/api/display/ws?display_ticket=tok'],
  ['http://100.64.0.9:9119/sub','ws://100.64.0.9:9119/sub/api/display/ws?display_ticket=tok'],
  ['http://studio.tailnet.ts.net:9119','ws://studio.tailnet.ts.net:9119/api/display/ws?display_ticket=tok'],
 ] as const)
  assert.equal(displayRemoteUrl(priv,path,'tok').href,expected)
 for(const bad of ['http://host','http://studio.example.invalid','https://name@host',base+'?p=1',base+'#x'])assert.throws(()=>displayRemoteUrl(bad,path,'x'))
 for(const bad of ['/','wss://other/',path+'?p=1','//outside'])assert.throws(()=>displayRemoteUrl(base,bad,'x'))
 for(const id of [4,5,6,250,251,255])assert.equal(isViewerInput(Uint8Array.of(id).buffer),true)
 for(const id of [0,2,3,82])assert.equal(isViewerInput(Uint8Array.of(id).buffer),false)
})

test(
 'remote display WebSockets honor networkProxy hooks without exposing display_ticket to PAC scripts',
 { timeout: 15000, skip: process.platform !== 'darwin' },
 async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-display-proxy-'))
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  t.after(() => {
   setNetworkProxy(null)
   rmSync(dir, { recursive: true, force: true })
  })
  execFileSync('/usr/bin/openssl', [
   'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
   '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1',
  ], { stdio: 'ignore' })
  const server = createHttpsServer({ key: readFileSync(key), cert: readFileSync(cert) })
  const wss = new WebSocketServer({ server })
  let sawUrl = ''
  wss.on('connection', (_ws, req) => {
   sawUrl = req.url ?? ''
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as { port: number }).port
  t.after(() => {
   for (const s of wss.clients) s.terminate()
   wss.close()
   server.closeAllConnections()
   server.close()
  })
  const resolved: string[] = []
  let proxyOpens = 0
  setNetworkProxy({
   resolve: async (url) => {
    resolved.push(url)
    return 'PROXY 127.0.0.1:8888'
   },
   openTls: async (rule, targetHost, targetPort, tlsOpts) => {
    assert.equal(rule, 'PROXY 127.0.0.1:8888')
    proxyOpens++
    return await new Promise<tls.TLSSocket>((resolve, reject) => {
     const sock = tls.connect({ host: targetHost, port: targetPort, ...tlsOpts, rejectUnauthorized: false })
     sock.once('secureConnect', () => resolve(sock))
     sock.once('error', reject)
    })
   },
  })
  let opened!: () => void
  const didOpen = new Promise<void>((resolve) => { opened = resolve })
  const screens = new Screens(
   (packet) => { if (packet.kind === 'open') opened() },
   () => ({ base: `https://127.0.0.1:${port}/hq` }),
  )
  t.after(() => screens.close())
  const fakeClient = Object.assign(new EventEmitter(), {
   request: async () => ({
    running: true,
    viewer_id: 'viewer-1',
    profile_key: 'default',
    path: '/api/display/ws',
    ticket: 'secret-display-ticket',
    lease: { holder: 'bot', epoch: 0 },
   }),
  }) as unknown as GatewayClient
  await screens.open(fakeClient, 'default', 'view-12345678')
  await didOpen
  assert.deepEqual(resolved, [`wss://127.0.0.1:${port}/hq/api/display/ws`])
  assert.equal(resolved[0].includes('secret-display-ticket'), false)
  assert.equal(proxyOpens, 1)
  assert.equal(sawUrl, '/hq/api/display/ws?display_ticket=secret-display-ticket')
 },
)

test('the screen keyboard preserves each Unicode scalar, releases modifiers in reverse and maps control keys',()=>{
 assert.deepEqual(displayText('A\t\r\nÅ🌱'),[65,0xff09,0xff0d,197,0x0101f331])
 const out:number[]=[]
 sendChord((k,down)=>out.push(down?k:-k),displayKeys.F12,['Meta','Ctrl'])
 assert.deepEqual(out,[0xffe3,0xffeb,0xffc9,-0xffc9,-0xffeb,-0xffe3])
})
test('Screens.open re-passes the previously minted viewer_id on reconnect for the same client and profile', async (t) => {
 const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
 await new Promise<void>((resolve) => server.once('listening', resolve))
 const port = (server.address() as { port: number }).port
 const seen: Record<string, unknown>[] = []
 const emitter = new EventEmitter()
 const client = Object.assign(emitter, {
  request: async (method: string, params: Record<string, unknown>) => {
   assert.equal(method, 'display.observe')
   seen.push(params)
   return {
    running: true,
    viewer_id: typeof params.viewer_id === 'string' ? params.viewer_id : 'viewer-one',
    ticket: 'once',
    path: '/api/display/ws',
    profile_key: 'test',
    lease: { holder: 'agent', viewer_hash: null, epoch: 1, since: 1 },
   }
  },
 }) as unknown as GatewayClient
 gatewayOrigin.set(client, 'ws://127.0.0.1:' + port)
 const screens = new Screens(() => {})
 t.after(() => {
  screens.close()
  return new Promise<void>((resolve) => server.close(() => resolve()))
 })
 const firstOpen = new Promise<void>((resolve) => server.once('connection', () => resolve()))
 await screens.open(client, 'jasper', 'view-one-1234')
 await firstOpen
 screens.close('view-one-1234')
 const secondOpen = new Promise<void>((resolve) => server.once('connection', () => resolve()))
 await screens.open(client, 'jasper', 'view-two-5678')
 await secondOpen
 assert.deepEqual(seen, [{ profile: 'jasper' }, { profile: 'jasper', viewer_id: 'viewer-one' }])
})
