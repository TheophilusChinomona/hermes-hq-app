/** What HQ added for Hermes v1.1.0, against a real password-protected gateway with fictional records. */
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { BotTransfer, savedGateway, transferOffer } from '../electron/botTransfer'
import type { Hermes } from '../electron/gateway'
import type { GatewayHttp } from '../electron/gatewayHttp'
import { jobExtras } from '../electron/jobExtras'
import { geminiModels, liveAccess, saveLiveAccess } from '../electron/liveAccess'
import { liveVoiceChoice } from '../electron/liveVoiceChoice'
import { hermesVersion } from '../electron/maintenance'
import { remoteJob } from '../electron/remoteJobs'
import type { AuthenticatedFetch } from '../electron/remoteTransport'
import { safetyRules } from '../electron/safetyRules'
import { skillReview } from '../electron/skillReview'
import { saveSpeechToText, speechToText } from '../electron/speechToText'
import { computerUse, videoReady } from '../electron/toolSetup'
import { projectBots } from '../src/shared/projectBots'
import type { SessionControlSnapshot } from '../vendor/hermes/gateway-contract.generated'

export async function checkHermesRelease(
  service: Hermes,
  api: GatewayHttp,
  fetch: AuthenticatedFetch,
  owner: (name: string) => string | undefined,
) {
  const profile = 'default'
  const failures: string[] = []
  // Each part stands alone, so one difference does not hide the others.
  const part = async (name: string, run: () => Promise<unknown>) => {
    try {
      await run()
      console.log('Verified ' + name + '.')
    } catch (error) {
      failures.push(name)
      console.error('FAILED ' + name + ':', error instanceof Error ? error.stack?.split('\n').slice(0, 14).join('\n') : error)
    }
  }

  await part('the version and update check', async () => {
    assert.match((await hermesVersion(api)) ?? '', /^1\.1\./)
  })

  await part('tool rules and safety settings', async () => {
    const safety = safetyRules(api, owner)
    let now = await safety({ profile, action: 'read' })
    assert.deepEqual(now.rules, [])
    assert.deepEqual(Object.keys(now.settings).sort(), ['privateUsage', 'proactive', 'recall', 'sharedAlways'])
    const first = now.revision
    now = await safety({ profile, action: 'rule', revision: first, key: 'mcp_mail_*', verb: 'ask', add: true })
    now = await safety({ profile, action: 'rule', revision: now.revision, key: 'mcp_mail_*', verb: 'deny' })
    assert.deepEqual(now.rules, [{ key: 'mcp_mail_*', verb: 'deny' }])
    await assert.rejects(safety({ profile, action: 'rule', revision: first, key: 'x', verb: 'ask', add: true }), /changed/)
    const on = now.settings.sharedAlways === true
    now = await safety({ profile, action: 'setting', revision: now.revision, name: 'sharedAlways', value: !on })
    now = await safety({ profile, action: 'setting', revision: now.revision, name: 'recall', value: 'sender' })
    assert.equal(now.settings.recall, 'sender')
  })

  await part('a job saved paused and its removal', async () => {
    const extras = jobExtras(api, owner)
    const draft = crypto.randomUUID()
    assert.deepEqual(await extras({ profile, action: 'support', draft }), { paused: true, delay: 0 })
    const fields = { name: 'Fictional watering', schedule: '15 9 1 1 *', prompt: 'Water list', deliver: 'local', model: '', provider: '' }
    const { id } = await extras({ profile, action: 'createPaused', draft, fields, skills: [] })
    assert.ok(id)
    await assert.rejects(extras({ profile, action: 'createPaused', draft, fields: { ...fields, name: 'Other' }, skills: [] }), /already/)
    // HQ only shows a job's random delay. If this is ever accepted, both apps can offer to change it.
    const refused = await fetch('/api/cron/jobs/' + id + '?profile=default', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ updates: { jitter_seconds: 300 } }),
    })
    assert.equal(refused.status, 400)
    const saved = await remoteJob({ profile, action: 'get', id }, api)
    assert.equal(saved.job?.name, fields.name)
    await service.rpc(profile, 'cron.manage', { action: 'remove', name: id })
    assert.deepEqual(await extras({ profile, action: 'exists', id }), { exists: false })
  })

  await part('live voice payment, model and Gemini settings', async () => {
    const access = await liveAccess(api, { profile, engine: 'gpt-live' })
    assert.ok(access && Object.keys(access.held ?? {}).length)
    const paid = await saveLiveAccess(api, { profile, engine: 'gpt-live', auth: 'api_key', model: 'gpt-live-1.2' })
    assert.equal(paid?.auth, 'api_key')
    assert.equal(paid?.model, 'gpt-live-1.2')
    const gemini = await liveAccess(api, { profile, engine: 'gemini-live' })
    assert.ok(gemini?.gemini, 'Gemini Live should be offered')
    const saved = await saveLiveAccess(api, { profile, engine: 'gemini-live', gemini: { pace: 'patient', search: true } })
    assert.deepEqual({ ...saved?.gemini, model: '' }, { pace: 'patient', search: true, model: '' })
    const voice = liveVoiceChoice(api, owner)
    await voice({ profile, engine: 'gemini-live', voice: 'Puck' })
    assert.equal((await voice({ profile, engine: 'gemini-live' })).voice, 'Puck')
    assert.deepEqual(await geminiModels(api, { profile }), [], 'No key is saved here')
  })

  await part('the speech to text services', async () => {
    const setup = await speechToText(api, { profile })
    assert.ok(setup && setup.providers.length > 2)
    assert.ok(setup.providers.some((row) => row.id === 'gemini'))
    const now = await saveSpeechToText(api, { profile, change: { provider: 'gemini' } })
    assert.equal(now?.selected, 'gemini')
    const smart = await saveSpeechToText(api, { profile, change: { gemini: { mode: 'smart', language: 'es' } } })
    assert.equal(smart?.gemini?.mode, 'smart')
    assert.equal(smart?.gemini?.language, 'es')
    assert.equal((await saveSpeechToText(api, { profile, change: { provider: '' } }))?.selected, '')
  })

  await part('computer use, video tools and withdrawn skills', async () => {
    const computer = await computerUse(api, { profile })
    assert.ok(computer && typeof computer.installed === 'boolean')
    assert.ok(await videoReady(api, { profile }))
    assert.deepEqual(await skillReview(api)({ profile, action: 'withdrawn' }), { withdrawn: [] })
  })

  await part('a project shared between Bots', async () => {
    await api({ profile, path: '/api/profiles', method: 'POST', body: { name: 'otto', clone_from: 'default' }, timeout: 120000 })
    await service.roster({ restart: true })
    const created = await service.rpc(profile, 'projects.create', { name: 'Fictional shelf' }) as { project?: { id?: string } }
    const id = created.project?.id
    assert.ok(id)
    const reply = await service.rpc(profile, 'projects.set_agents', { id, agents: ['default', 'otto'] }) as { project?: { agents?: unknown } }
    assert.deepEqual([...(projectBots(reply.project ?? {}) ?? [])].sort(), ['default', 'otto'])
  })

  await part('goal wording and the chat-only approval choice', async () => {
    const { sid } = await service.send({ id: crypto.randomUUID(), profile, fresh: true, text: 'Start the shelf list.', files: [] })
    // A command waits for the reply before it.
    let chat = await service.open({ profile, sid })
    for (let i = 0; i < 80 && (chat.running || !chat.rows.some((row) => row.role === 'assistant')); i++) {
      await wait(250)
      chat = await service.open({ profile, sid })
    }
    const rpc = <T,>(method: string, params: object) => service.rpc(profile, method as never, params as never) as Promise<T>
    await service.commands.run({
      profile, sid, name: 'goal', command: '/goal List the shelves',
      reviewed: true, revision: chat.revision, generation: chat.generation,
    })
    const read = async () => (await rpc<{ control: SessionControlSnapshot }>('session.control.read', { session_id: sid })).control
    let control = await read()
    for (let i = 0; i < 40 && !control.goal; i++) { await wait(250); control = await read() }
    assert.equal(control.goal?.title, 'List the shelves')
    let edited
    for (let i = 0; i < 20 && !edited; i++) {
      control = await read()
      edited = await service.sessionControl({
        profile, sid, action: 'goal.edit', revision: control.revision, args: { text: 'List the upper shelves' },
      }).catch((error) => { if (!/Activity changed/.test(String(error))) throw error })
    }
    assert.equal(edited?.control.goal?.title, 'List the upper shelves')
    const ask = (action: 'status' | 'on' | 'off') => service.chatApproval({ profile, sid, action })
    assert.equal((await ask('status')).supported, true)
    assert.equal((await ask('on')).on, true)
    assert.equal((await ask('off')).on, false)
  })

  await part('copying a Bot to another gateway and undoing it', async () => {
    const end = savedGateway(fetch)
    const here = (call: Parameters<typeof end>[0]) =>
      api({ ...call, profile, includeDefaultProfile: true, largeToolOutput: true, explain: true })
    const offer = await transferOffer(here, end)
    assert.equal(offer.problem, undefined)
    assert.ok(offer.bots.some((bot) => bot.id === 'otto'))
    let left: string[] = []
    const transfer = new BotTransfer(here, undefined, { read: () => left, save: (paths) => { left = paths } })
    await assert.rejects(transfer.start('library', end, [{ id: 'otto', name: 'otto' }]), /already used/)
    await transfer.start('library', end, [{ id: 'otto', name: 'otto-copy' }])
    for (let i = 0; i < 600 && !['done', 'failed', 'cancelled'].includes(transfer.job!.phase); i++) await wait(250)
    assert.deepEqual(left, [], 'The archive holds API keys and must be deleted')
    assert.equal(transfer.job?.phase, 'done', transfer.job?.error)
    assert.deepEqual(transfer.job?.created, ['otto-copy'])
    const names = async () => ((await end({ path: '/api/ops/transfer/profiles' })).names as string[])
    assert.ok((await names()).includes('otto-copy'))
    await transfer.undo()
    assert.equal(transfer.job?.undo, 'done', transfer.job?.error)
    assert.ok(!(await names()).includes('otto-copy'))
  })

  assert.deepEqual(failures, [], 'These parts did not match the real gateway')
}
