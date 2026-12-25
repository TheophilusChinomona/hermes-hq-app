import assert from 'node:assert/strict'
import test from 'node:test'
import { LinkedProfiles, type ProfileSource } from '../electron/linkedProfile'
import { allowsRead } from '../src/shared/readOnly'
import { defaultHead, themed } from '../src/hq/heads/head'
import type { Bot, Ops } from '../src/shared/types'
import type { LinkedProfileRequest } from '../src/shared/linkedProfile'

const base = {
  id: 'ivy',
  name: 'Ivy',
  description: 'Reads the news',
  color: '#123456',
  shape: 'blob',
  model: 'studio',
  provider: 'fixture',
  headRevision: 2,
  hidden: false,
} as Bot
type Call = { method: string; params: any }

function fixture(engine: 'hermes' | 'openclaw' = 'hermes') {
  const state = {
    bot: { ...base },
    emoji: '🌿',
    soul: 'Be brief.',
    hash: 'a'.repeat(64),
    calls: [] as Call[],
    closed: 0,
    linked: true,
    readOnly: false,
    managed: true,
    lag: 0,
    warn: false,
    asset: '',
    files: true,
    before: (_: string) => {},
  }
  let shown: Bot | undefined
  const log = (method: string, params: any) => {
    state.before(method)
    state.calls.push({ method, params })
  }
  const shared = {
    roster: async () => {
      if (state.lag > 0) {
        state.lag--
        return [shown ?? state.bot]
      }
      return [state.bot, { ...base, id: 'otto', name: 'Otto' }]
    },
    rpc: async (_profile: string, method: string) =>
      method === 'model.options'
        ? {
            provider: 'fixture',
            model: 'studio',
            providers: [
              {
                slug: 'fixture',
                name: 'Local',
                models: ['studio', 'draft', 'off'],
                unavailable_models: ['off'],
              },
              { slug: 'closed', name: 'Closed', models: ['x'], authenticated: false },
              { slug: '', models: ['y'] },
            ],
          }
        : method === 'profiles.describe'
          ? { name: 'ivy', soul: state.soul }
          : { found: !!state.asset, data: state.asset },
    close: () => {
      state.closed++
    },
  }
  const edit = async ({ changes }: Ops['edit'][0]) => {
    log('edit', changes)
    shown = state.bot
    const { photoData, head, ...rest } = changes
    state.bot = {
      ...state.bot,
      ...rest,
      ...(head !== undefined ? { head: head ?? undefined, headRevision: state.bot.headRevision! + 1 } : {}),
      ...(photoData === null ? { photo: false } : {}),
    } as Bot
    return state.bot
  }
  const client = (engine === 'hermes'
    ? {
        ...shared,
        engine,
        edit,
        configure: async (q: Ops['configure'][0]) => {
          log('configure', q)
          if (state.warn && !q.changes.confirm_expensive_model)
            return { ok: false, confirm_required: true, confirm_message: 'This model costs more.' }
          if (q.changes.soul !== undefined) state.soul = q.changes.soul!
          return { ok: true, applied: { model: true, soul: true } }
        },
      }
    : {
        ...shared,
        engine,
        edit,
        managed: () => state.managed,
        wire: () => ({
          supports: (method: string) => state.files || !method.startsWith('agents.files'),
          allows: () => true,
          valid: () => true,
          epoch: '1',
          request: async (method: string, params: any) => {
            if (method === 'agents.list') return { agents: [{ id: 'ivy', identity: { emoji: state.emoji } }] }
            if (method === 'agents.files.get')
              return { agentId: 'ivy', file: { name: 'SOUL.md', content: state.soul, hash: state.hash } }
            log(method, params)
            shown = state.bot
            if (method === 'agents.files.set') state.soul = params.content
            else {
              if (params.emoji) state.emoji = params.emoji
              state.bot = {
                ...state.bot,
                ...(params.name ? { name: params.name } : {}),
                ...(params.model ? { model: params.model.split('/').at(-1) } : {}),
              }
            }
            return { ok: true, agentId: 'ivy' }
          },
        }),
      }) as unknown as ProfileSource
  const saved: unknown[] = []
  const links = new LinkedProfiles(
    (t) => state.linked && t.id === 'shop' && t.profile === 'ivy',
    () => state.readOnly,
    () => ({ client, check: () => {}, close: () => client.close() }),
    (target, bot) => saved.push({ ...target, ...bot }),
    async () => {},
  )
  const ask = (q: object) => links.request({ id: 'shop', profile: 'ivy', ...q } as LinkedProfileRequest)
  return { state, ask, saved, links }
}
const opened = { name: 'Ivy', description: 'Reads the news', emoji: '' }

test('a linked Bot is read and renamed on its own gateway, and only the changed parts are sent', async () => {
  const { state, ask, saved } = fixture()
  const { info } = await ask({ action: 'read' })
  assert.deepEqual(
    [info!.name, info!.description, info!.model, info!.writable, info!.photo, info!.headRevision],
    ['Ivy', 'Reads the news', 'studio', true, false, 2],
  )
  // The list still shows the old name for a moment. The write is never repeated.
  state.lag = 0
  const change = ask({ action: 'save', opened, changes: { name: ' Ivy Studio ' } })
  const next = await change
  assert.equal(next.info!.name, 'Ivy Studio')
  assert.deepEqual(state.calls, [{ method: 'edit', params: { name: 'Ivy Studio' } }])
  assert.deepEqual((saved[0] as { name: string }).name, 'Ivy Studio')
  assert.equal(state.closed, 2)
  await assert.rejects(
    ask({ action: 'save', opened, changes: { name: 'Late' } }),
    /changed while you were editing/,
  )
  await assert.rejects(
    ask({ action: 'save', opened: { ...opened, name: 'Ivy Studio' }, changes: { emoji: '🌿' } }),
    /didn’t save/,
  )
  for (const name of ['', ' ', 'x'.repeat(81), 'a\u0000b'])
    await assert.rejects(
      ask({ action: 'save', opened: { ...opened, name: 'Ivy Studio' }, changes: { name } }),
      /characters/,
    )
  assert.equal(state.calls.length, 1)
  assert.equal(state.closed, 8)
})

test('a write whose result never shows is reported, and a lagging list is only read again', async () => {
  const slow = fixture('openclaw')
  slow.state.before = () => {
    slow.state.lag = 2
  }
  const { info } = await slow.ask({
    action: 'save',
    opened: { ...opened, emoji: '🌿' },
    changes: { name: 'Fern', emoji: '🪴' },
  })
  assert.deepEqual([info!.name, info!.emoji], ['Fern', '🪴'])
  assert.deepEqual(slow.state.calls, [
    { method: 'agents.update', params: { agentId: 'ivy', name: 'Fern', emoji: '🪴' } },
  ])
  const stuck = fixture('openclaw')
  stuck.state.before = () => {
    stuck.state.lag = 50
  }
  await assert.rejects(
    stuck.ask({ action: 'save', opened: { ...opened, emoji: '🌿' }, changes: { name: 'Fern' } }),
    /Couldn’t verify/,
  )
  assert.equal(stuck.state.calls.length, 1)
  assert.deepEqual(stuck.saved, [])
})

test('links, read-only gateways and missing management access stop every write', async () => {
  const { state, ask, links } = fixture()
  await assert.rejects(links.request({ id: 'shop', profile: 'otto', action: 'read' }), /link changed/)
  await assert.rejects(ask({ action: 'remove' }), /link changed/)
  state.readOnly = true
  assert.equal((await ask({ action: 'read' })).info!.writable, false)
  for (const q of [
    { action: 'save', opened, changes: { name: 'No' } },
    { action: 'face', head: null, headRevision: 2 },
    {
      action: 'model',
      opened: { provider: 'fixture', model: 'studio' },
      provider: 'fixture',
      model: 'draft',
    },
    { action: 'saveInstructions', original: 'Be brief.', text: 'No' },
  ])
    await assert.rejects(ask(q), /management access/)
  state.readOnly = false
  state.bot = { ...state.bot, hidden: true }
  await assert.rejects(ask({ action: 'read' }), /link changed/)
  state.linked = false
  await assert.rejects(ask({ action: 'read' }), /link changed/)
  assert.deepEqual(state.calls, [])
  const claw = fixture('openclaw')
  claw.state.managed = false
  const { info } = await claw.ask({ action: 'read' })
  assert.deepEqual(
    [info!.writable, info!.models, info!.instructions, info!.drawing],
    [false, false, false, true],
  )
  // The drawing is this Mac's own. A shared photo is not.
  await claw.ask({ action: 'face', head: null, headRevision: 2 })
  claw.state.bot = { ...claw.state.bot, photo: true }
  assert.equal((await claw.ask({ action: 'read' })).info!.drawing, false)
  await assert.rejects(claw.ask({ action: 'face', head: null, headRevision: 3 }), /management access/)
  await assert.rejects(claw.ask({ action: 'save', opened, changes: { name: 'No' } }), /management access/)
  assert.equal(allowsRead('linkedProfile', { action: 'read' }), true)
  assert.equal(allowsRead('linkedProfile', { action: 'save' }), false)
  assert.equal(allowsRead('linkedProfile', { action: 'model' }), false)
})

test('a face is saved over the version that was opened, and a photo is only replaced when it is the same one', async () => {
  const head = themed(defaultHead('ivy', false), 'robot')
  const { state, ask } = fixture()
  await assert.rejects(ask({ action: 'face', head: { theme: 'nope' }, headRevision: 2 }), /Choose a face/)
  await assert.rejects(ask({ action: 'face', head, headRevision: 1 }), /changed while/)
  const { info } = await ask({
    action: 'face',
    head: { ...head, private: 'x' },
    headRevision: 2,
    color: '#112233',
  })
  assert.equal(info!.headRevision, 3)
  assert.equal(info!.face.head!.theme, 'robot')
  assert.doesNotMatch(JSON.stringify(state.calls), /private/)
  const claw = fixture('openclaw')
  claw.state.bot = { ...claw.state.bot, photo: true, avatarRevision: 'one' }
  claw.state.asset = 'data:image/png;base64,AAAA'
  assert.equal((await claw.ask({ action: 'read' })).info!.photo, true)
  await assert.rejects(claw.ask({ action: 'face', head, headRevision: 2, avatar: 'older' }), /changed while/)
  await claw.ask({ action: 'face', head, headRevision: 2, avatar: 'one' })
  assert.equal(claw.state.calls[0].params.photoData, null)
  // The drawing was saved but the photo in front of it could not be removed.
  const stuck = fixture()
  stuck.state.bot = { ...stuck.state.bot, hasAvatar: true, avatarRevision: 'one', pendingSave: 'photo' }
  stuck.state.asset = 'data:image/png;base64,AAAA'
  await assert.rejects(
    stuck.ask({ action: 'face', head, headRevision: 2, avatar: 'one' }),
    /didn’t save all changes/,
  )
  assert.deepEqual(stuck.saved, [])
})

test('the default model asks before an expensive or shared change, and refuses one the gateway no longer offers', async () => {
  const { state, ask } = fixture()
  const { models } = await ask({ action: 'models' })
  assert.deepEqual(models, {
    provider: 'fixture',
    model: 'studio',
    providers: [{ slug: 'fixture', name: 'Local', models: ['studio', 'draft'] }],
  })
  const pick = {
    action: 'model',
    opened: { provider: 'fixture', model: 'studio' },
    provider: 'fixture',
    model: 'draft',
  }
  state.warn = true
  assert.deepEqual(await ask(pick), { warning: 'This model costs more.' })
  const done = await ask({ ...pick, confirm: true })
  assert.equal(done.info!.model, 'draft')
  await assert.rejects(ask({ ...pick, model: 'off' }), /available model/)
  await assert.rejects(ask({ ...pick, opened: { provider: 'fixture', model: 'other' } }), /changed while/)
  const claw = fixture('openclaw')
  assert.match((await claw.ask(pick)).warning!, /shared default for @ivy/)
  assert.deepEqual(claw.state.calls, [])
  await claw.ask({ ...pick, confirm: true })
  assert.deepEqual(claw.state.calls, [
    { method: 'agents.update', params: { agentId: 'ivy', model: 'fixture/draft' } },
  ])
})

test('instructions save over the version that was read, and hidden text is never written back', async () => {
  const { state, ask } = fixture()
  assert.equal((await ask({ action: 'instructions' })).instructions, 'Be brief.')
  await ask({ action: 'saveInstructions', original: 'Be brief.', text: 'Be kind.' })
  assert.equal(state.calls[0].params.expectedSoul, 'Be brief.')
  await assert.rejects(
    ask({ action: 'saveInstructions', original: 'Be brief.', text: 'Again' }),
    /changed while/,
  )
  await assert.rejects(
    ask({ action: 'saveInstructions', original: 'Be kind.', text: 'x'.repeat(1_000_001) }),
    /too long/,
  )
  const claw = fixture('openclaw')
  await claw.ask({ action: 'saveInstructions', original: 'Be brief.', text: 'Be kind.' })
  assert.deepEqual(claw.state.calls[0].params, {
    agentId: 'ivy',
    name: 'SOUL.md',
    content: 'Be kind.',
    expectedHash: 'a'.repeat(64),
  })
  claw.state.soul = 'Open https://example.com/?token=fictional-value-123456'
  await assert.rejects(claw.ask({ action: 'instructions' }), /protected/)
  claw.state.files = false
  await assert.rejects(claw.ask({ action: 'instructions' }), /management access/)
})

test('two saves for one Bot run one after the other', async () => {
  const { ask, state } = fixture()
  const results = await Promise.allSettled([
    ask({ action: 'save', opened, changes: { name: 'First' } }),
    ask({ action: 'save', opened, changes: { name: 'Second' } }),
  ])
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'rejected'],
  )
  assert.equal(state.calls.length, 1)
})
