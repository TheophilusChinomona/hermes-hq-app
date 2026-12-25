import { once } from 'node:events'
import type { ElectronApplication } from '@playwright/test'
import type { Fixture } from './fixture'

export const base = 'https://studio.example.invalid:10000'
// Keep the real IPC, loopback callback, account store and dashboard protocol. Only
// the system browser, remote HTTPS service and destination of the WSS dial are fake.
export async function installStudio(app: ElectronApplication, studio: Fixture, standalone = false, origin = base) {
  if (!studio.gateway.address()) await once(studio.gateway, 'listening')
  const address = studio.gateway.address()
  if (!address || typeof address === 'string') throw Error('Missing Studio test socket')
  studio.gateway.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'event',
        params: { type: 'gateway.ready', payload: standalone ? { resumed_handshake: false, heartbeat: true } : { session_authority: true } },
      }),
    )
  })
  await app.evaluate(
    ({ shell }, { base, port }) => {
      const loopback = globalThis.fetch
      const Socket = globalThis.WebSocket
      const tickets = new Set<string>()
      const browser = globalThis as typeof globalThis & { studioAttempts: number }
      browser.studioAttempts = 0
      const remoteJob={profile:'jasper',id:'studio-0',name:'Morning briefing',no_agent:true,script:'room.py',prompt:'',
        schedule:{expr:'0 8 * * 1-5'},deliver:'local',enabled_toolsets:[],timezone:'Europe/Paris'}
      let verified = false
      shell.openExternal = async (raw) => {
        const url = new URL(raw)
        const query = url.searchParams
        if (
          url.origin + url.pathname !== base + '/auth/native/authorize' ||
          query.get('provider') !== 'nous' ||
          query.get('code_challenge_method') !== 'S256' ||
          !query.get('code_challenge') ||
          !query.get('state')
        )
          throw Error('Invalid browser handoff')
        const callback = new URL(query.get('redirect_uri')!)
        if (!/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(callback.href)) throw Error('Non-local callback')
        if (++browser.studioAttempts === 1) return // Leave the first attempt open for cancellation.
        callback.searchParams.set('state', query.get('state')!)
        callback.searchParams.set('code', 'fixture-code')
        await loopback(callback, { redirect: 'error' })
      }
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== base) throw Error('Unexpected destination')
        if (url.pathname === '/api/status')
          return Response.json({ auth_required: true, auth_providers: ['nous'], auth_flows: ['native_pkce'] })
        if (url.pathname === '/auth/native/token') {
          const grant = JSON.parse(String(init?.body))
          if (grant.code !== 'fixture-code' || !grant.code_verifier)
            return new Response(null, { status: 400 })
          return Response.json({
            user_id: 42,
            provider: 'nous',
            access_token: 'fixture-access',
            refresh_token: 'fixture-refresh',
            expires_at: Date.now() / 1000 + 3600,
          })
        }
        if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access')
          return new Response(null, { status: 401 })
        if (url.pathname === '/api/auth/me') {
          verified = true
          return Response.json({ user_id: 42 })
        }
        if (verified && url.pathname === '/api/auth/ws-ticket' && init?.method === 'POST') {
          const ticket = crypto.randomUUID()
          tickets.add(ticket)
          return Response.json({ ticket })
        }
        if(verified&&url.pathname.startsWith('/api/cron/')&&url.searchParams.get('profile')==='jasper'){
          const key=url.pathname.slice('/api/cron/'.length)
          if(key==='jobs'&&init?.method==='GET')return Response.json([remoteJob])
          if(key==='jobs/studio-0'&&init?.method==='PUT'){
            const {updates}=JSON.parse(String(init.body))
            if(Object.keys(updates).join()!=='name')return new Response(null,{status:400})
            remoteJob.name=updates.name
            return Response.json(remoteJob)
          }
          if(key==='jobs/studio-0/runs')return Response.json({runs:[{id:'studio-output',profile:'jasper',title:'First result',started_at:123400}]})
          if(key==='delivery-targets')return Response.json({targets:[{id:'studio',name:'Team room',home_target_set:true}]})
          if(key==='blueprints')return Response.json({blueprints:[{key:'agenda',title:'Agenda',fields:[{name:'team',label:'Team',type:'text'}]}]})
          if(key==='blueprints/instantiate'){
            const body=JSON.parse(String(init?.body))
            if(body.values.team==='South'&&body.blueprint==='agenda')return Response.json({id:'studio-2',profile:'jasper'})
          }
        }
        throw Error('Unexpected Studio request')
      }
      globalThis.WebSocket = class extends Socket {
        constructor(input: string | URL, protocols?: string | string[]) {
          const url = new URL(input)
          if (url.origin + url.pathname === base.replace('https:', 'wss:') + '/api/ws') {
            if (!tickets.delete(url.searchParams.get('ticket')!)) throw Error('Missing or reused ticket')
            super('ws://127.0.0.1:' + port + '/' + url.searchParams.get('profile'), protocols)
          } else {
            if (url.hostname !== '127.0.0.1') throw Error('Unexpected WebSocket destination')
            super(input, protocols)
          }
        }
      }
    },
    { base: origin, port: address.port },
  )
}
