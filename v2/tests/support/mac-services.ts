import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { MacBridge } from '../../electron/macAccess'
import type { PushNative } from '../../electron/macPush'
import { accessKinds } from '../../src/shared/macAccess'
export async function macPrivacy() {}
/** The fixture's microphone is always allowed. Nothing opens System Settings. */
export const microphoneAccess = async (_open?: boolean) => ({ status: 'granted' as const })
export function nativeMacPush():PushNative {
  const service={
    permission:'allowed' as 'denied'|'allowed',requests:0,registered:0,unregistered:0,
    receive:undefined as ((packet:string)=>void)|undefined,
  }
  Object.assign(globalThis,{pushFixture:service})
  return {
    pushTopic:()=> 'com.hqbot.preview2.mac',
    pushPermission:async ask=>{if(ask)service.requests++;return service.permission},
    observePush:receive=>{service.receive=receive},
    localPush:()=>false,
    register:async()=>{service.registered++;return 'b'.repeat(64)},
    unregister:()=>{service.unregistered++},
  }
}
export function nativeAlerts() {
  const state = globalThis as typeof globalThis & { pushFixture?: { permission: 'denied' | 'allowed' } }
  return { app: 'com.hqbot.preview2.mac', permission: async () => state.pushFixture?.permission ?? 'allowed' }
}
export function nativeWidgets() {
  return { folder: join(process.env.HQ_BOT_TEST_HOME!, 'widgets') }
}
type Packet = Record<string, unknown>
let fixture: MacBridge | undefined
export function nativeMacAccess(): MacBridge {
  if (fixture) return fixture
  const pending: Packet[] = []
  let listen: ((item: Packet) => void) | undefined
  const replies = new Map<string, (value: Packet) => void>()
  const push = (packet: Packet) => {
    if (!listen) pending.push(packet)
    else {
      const send = listen
      listen = undefined
      send(packet)
    }
  }
  Object.assign(globalThis, {
    chooseSuggestion: (conversation: string) => push({ conversation }),
    testShortcut: (command: string, args: Packet) =>
      new Promise((resolve) => {
        const ticket = randomUUID()
        const timer = setTimeout(() => {
          push({ cancel: ticket })
          replies.delete(ticket)
          resolve({ error: 'Fixture timed out' })
        }, 12000)
        replies.set(ticket, (msg) => {
          clearTimeout(timer)
          resolve(msg)
        })
        push({ ticket, command, args, expires: Date.now() + 30000 })
      }),
  })

  const attempts: Record<string, unknown>[] = []
  Object.assign(globalThis, { macAttempts: attempts })
  return (fixture = async (input) => {
    attempts.push(input)
    switch (input.action) {
      case 'shortcutNext':
        return (
          pending.shift() ??
          (await new Promise<Packet>((resolve) => {
            listen = resolve
          }))
        )
      case 'shortcutResult':
        replies.get(String(input.ticket))?.(input)
        replies.delete(String(input.ticket))
        return { accepted: true }
      case 'shortcutClose':
        push({ closed: true })
        return {}
      case 'protectedPrompt':
        if (input.site !== 'studio.example' || input.profile !== 'jasper' || input.gateway !== 'Local Hermes')
          return { status: 'failed' }
        if (attempts.filter((entry) => entry.action === 'protectedPrompt').length === 1) return { status: 'cancelled' }
        return input.field === 'save'
          ? { status: 'done', identifier: 'fictional-login', value: 'fictional-response' }
          : { status: 'done', value: ' 165489 ' }
      case 'reloadWidgets':
      case 'placedWidgets':
      case 'observeChats':
      case 'donate':
      case 'forgetChats':
      case 'sharePicker':
      case 'shareReceipt':
        return { status: 'done' }
      case 'status':
        await (globalThis as typeof globalThis & { macStatusGate?: Promise<void> }).macStatusGate
        return Object.fromEntries(accessKinds.map((kind) => [kind, 'allowed']))
      case 'authorize':
        return { permission: 'allowed' }
      case 'compose':
        return { status: 'done' }
      case 'import':
        return {
          status: 'done',
          result: {
            total: 2,
            items: [
              {
                id: 'paper-1',
                title: 'Ask about linen',
                notes: 'Choose A4.',
                list: 'Press',
                due: '2028-05-09',
                repeat: 'weekly',
              },
              { id: 'paper-2', title: 'Confirm printer', list: 'Press', due: '2028-05-10T15:00:00Z' },
            ],
          },
        }
      case 'perform':
        return {
          status: 'done',
          result: { count: 1, contacts: [{ name: 'Dana', emails: [{ value: 'dana@example.test' }] }] },
        }
      default:
        throw Error('Unknown fixture request')
    }
  })
}
