import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LiveTarget } from '../../scripts/live-guard'
import { Fixture } from './fixture'

/** A loopback gateway with fictional Bots for the live test guard. */
export const target: LiveTarget = { gateway: '', install: 'fixture-install', profile: 'toast', name: 'Toast', session: 'toast-main' }
const replies: [RegExp, string][] = [[/20 plus 23/, 'LIVE-43'], [/^Add 1/, 'LIVE-44'], [/^Use your terminal/, 'tool-42']]
const reads = /^(session\.(list|resume|transcript|stats|context_breakdown|control\.read|account_usage)|profiles\.(list|describe|get_asset)|groups\.(capabilities|list|state|log)|.*\.(list|status|describe|catalog|options|ping|get|runtime_check|bars)|bot_delivery\.list|complete\.slash)$/

declare module './fixture' { interface Fixture { install: string } }
Fixture.prototype.install = 'fixture-install'

export async function liveGateway(name: string) {
  const root = process.env.HQ_GUARD_EVIDENCE || tmpdir()
  await mkdir(root, { recursive: true })
  const dir = await realpath(await mkdtemp(join(root, name + '-')))
  const server = new Fixture()
  await once(server.gateway, 'listening')
  const { port } = server.gateway.address() as { port: number }
  const home = join(dir, '.hermes'), bin = join(dir, 'hermes')
  await mkdir(home)
  await writeFile(bin, `#!/bin/sh\nprintf '{"url":"ws://127.0.0.1:${port}/%s","protocols":["hermes-gateway-v1"],"instance_id":"test","profile_id":"%s"}\\n' "$2" "$2"\n`, { mode: 0o700 })
  let seen = (_profile: string, _method: string) => {}
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    seen(profile, method)
    const result = answer(profile, method, params)
    if (method === 'groups.capabilities') return { ...(result as object), authority_gateway_id: server.install }
    // As real Hermes answered on Dec 22: no owner and no `available`, even for
    // an existing chat with no messages. Only a missing chat says it is gone.
    if (method === 'session.transcript' && !server.threads.has(params.session_id)) return { ...(result as object), available: false }
    const reply = method === 'prompt.submit' && replies.find(([ask]) => ask.test(params.text))
    if (reply) setTimeout(() => server.threads.has(params.session_id) && server.complete(profile, reply[1], params.session_id), 60)
    return result
  }
  const env = { ...process.env, HQ_BOT_TEST_HOME: dir, HQ_BOT_HERMES: bin, HQ_BOT_NAME: 'Alex Morgan', HERMES_HOME: home,
    HERMES_KANBAN_HOME: home, HERMES_HQ_PUSH_DATA_DIR: join(home, 'plugin-data') } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  return { server, dir, env, port, onCall: (fn: (profile: string, method: string) => void) => { seen = fn } }
}
export function close(server: Fixture) {
  for (const socket of server.gateway.clients) socket.terminate()
  server.gateway.close()
}
// HQ lists plugins, jobs and waiting chats itself in the background. Only those exact reads are allowed.
const isRead = ({ method, params }: Fixture['calls'][number]) =>
  reads.test(method) || method === 'session.active_list' ||
  (['plugins.manage', 'cron.manage'].includes(method) && params.action === 'list')
export const writes = (server: Fixture) => server.calls.filter((call) => !isRead(call))
  .map(({ profile, method, params }) => ({ profile, method, sid: params.session_id, text: params.text }))
export const remove = (server: Fixture, id: string) => {
  server.profiles = server.profiles.filter((bot) => bot.name !== id)
  server.threads.delete(id + '-main')
}
