import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { OpenClawProfiles } from '../electron/openClawProfiles'
import { editParams, Profiles } from '../electron/profiles'
import { reconcile, safePayload } from '../electron/sync'
import { rosterCopy } from '../src/shared/continuity'
import { describeHead } from '../src/hq/heads/describe'
import { FORM_LABELS } from '../src/hq/heads/labels'
import {
  defaultHead,
  FORMS,
  HEAD_KEY,
  headKey,
  HQ_COLORS,
  HQ_FORMS,
  OFFERED_THEMES,
  parseHead,
  rollHead,
  seededRandom,
  storedHead,
  themed,
} from '../src/hq/heads/head'
import { isHeadMirror, mainBotProfile, toBot } from '../src/shared/identity'
import type {
  CanonicalProfileRow,
  ProfilesConfigureParams,
} from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const row: CanonicalProfileRow = {
  name: 'studio',
  path: '/fixture/studio',
  ui_meta: {
    'hermes-bots': { title: 'Studio', custom: true, shape: 'circle', pinned: true },
    'hq-bot': { shape: 'clover', extra: 3 },
    'dispatch-head': { v: 6, theme: 'matrix', color: 'teal', form: 'leaf', seed: 129, look: 'stars' },
  },
  ui_meta_revisions: { 'hermes-bots': 8, 'hq-bot': 4, 'dispatch-head': 2 },
}
const studio = defaultHead(row.name)
const robot = themed(studio, 'robot')

test('HQ is the default, keeps its own accent setting and leaves V1 Shapes intact', () => {
  assert.equal(OFFERED_THEMES[0], 'hq')
  assert.deepEqual(defaultHead(''), defaultHead('default'))
  assert.equal(defaultHead('default').form, 'cloud')
  assert.equal(defaultHead('jasper').form, 'sun')
  assert.equal(studio.form, 'hex')
  assert.equal(defaultHead('default').accentDot, true)
  assert.equal(defaultHead('default', false).accentDot, false)
  assert.equal(defaultHead('studio', true).accentDot, true)
  assert.equal(themed(robot, 'hq').accentDot, false)
  assert.equal(parseHead({ theme: 'hq' })?.accentDot, false)
  assert.deepEqual(defaultHead(' STUDIO '), studio)
  const random = seededRandom(9)
  for (let i = 0; i < 100; i++) {
    for (const head of [defaultHead(String(i)), rollHead(random)]) {
      assert.equal(head.theme, 'hq')
      assert.ok(HQ_FORMS.some((form) => form === head.form))
      assert.ok(HQ_COLORS.includes(head.color))
      assert.equal(head.tile, 'none')
      assert.equal(head.accentDot, false)
    }
  }
  const accented = { ...studio, accentDot: true }
  assert.deepEqual(parseHead(storedHead(accented)), accented)
  assert.notEqual(headKey(studio), headKey(accented))
  assert.equal(parseHead({ theme: 'hq', form: 'unknown' })?.form, 'cloud')
  for (const form of FORMS) {
    const classic = { ...themed(accented, 'shape'), form }
    assert.equal(themed(classic, 'hq').form, form)
    assert.equal('accentDot' in storedHead(classic), false)
    assert.deepEqual(
      toBot({ name: 'test', path: '', ui_meta: { [HEAD_KEY]: storedHead(classic) } }).head,
      classic,
    )
  }
})

test('each HQ shape can be described, saved and switched to a valid V1 shape', () => {
  for (const form of HQ_FORMS) {
    const { parts } = describeHead('HQ ' + FORM_LABELS[form], 'robot')
    assert.equal(parts.theme, 'hq')
    assert.equal(parts.form, form)
    const face = { ...studio, form, accentDot: true }
    assert.deepEqual(parseHead(storedHead(face)), face)
    assert.ok(FORMS.some((option) => option === themed(face, 'shape').form))
  }
  assert.equal(describeHead('cat', 'robot').parts.theme, undefined)
  assert.equal(describeHead('robot ghost').parts.shape, 'ghost')
  assert.equal(describeHead('matrix leaf').parts.form, 'leaf')
})

test('the automatic dot follows the available main Bot and leaves saved faces alone', () => {
  const bots = ['default', 'studio'].map((name) => toBot({ name, path: '' }))
  assert.equal(mainBotProfile(bots), 'default')
  assert.equal(mainBotProfile(bots, 'studio'), 'studio')
  assert.equal(mainBotProfile(bots, ''), '')
  assert.equal(mainBotProfile(bots, 'missing'), '')
  assert.equal(mainBotProfile([{ ...bots[1], hidden: true }], 'studio'), '')
  assert.ok(rosterCopy(bots).every((bot) => bot.usesDefaultFace))
  for (const bot of bots) {
    const accentDot = bot.id !== 'default'
    const saved = storedHead({ ...bot.head!, accentDot })
    const edited = toBot({ name: bot.id, path: '', ui_meta: { [HEAD_KEY]: saved } })
    assert.equal(edited.usesDefaultFace, false)
    assert.equal(edited.head?.accentDot, accentDot)
  }
})

test('My Style uses native JSON data even for its first sync, and the offline roster keeps only the face', () => {
  const key = 'hqn.head.style'
  const settings = { [key]: storedHead(robot) }
  const { update } = reconcile('settings', settings, undefined, undefined, 100)
  const style = (update?.data as Record<string, { v: { d: string } }>)[key]
  assert.deepEqual(JSON.parse(Buffer.from(style.v.d, 'base64').toString()), settings[key])
  assert.deepEqual(safePayload('settings', update?.data, true), settings)
  const bot = toBot(row)
  const head = { ...bot.head!, unknown: 'discard' }
  const copy = rosterCopy([{ ...bot, head, image: 'discard' }])[0]
  assert.deepEqual(copy.head, bot.head)
  assert.equal(copy.image, undefined)
})

// Hermes advances per-key revisions even when a null removes the key.
function apply(source: CanonicalProfileRow, params: ProfilesConfigureParams) {
  const saved = structuredClone(source)
  saved.ui_meta ??= {}
  saved.ui_meta_revisions ??= {}
  for (const [key, value] of Object.entries(params.ui_meta ?? {})) {
    const current: number = saved.ui_meta_revisions[key] ?? 0
    assert.equal(params.ui_meta_expected_revisions?.[key], current)
    if (value === null) delete saved.ui_meta[key]
    else saved.ui_meta[key] = value
    saved.ui_meta_revisions[key] = current + 1
  }
  return saved
}

function profiles(request: (method: string, params: Record<string, unknown>) => unknown) {
  return new Profiles(() => ({ request }) as unknown as GatewayClient)
}

test('all native themes override stale shapes, survive Mac edits and keep unrelated metadata', () => {
  const saved = toBot(row)
  assert.equal(saved.head?.theme, 'matrix')
  assert.equal(saved.head?.form, 'leaf')
  assert.equal(saved.head?.seed, 129)
  assert.equal(saved.headRevision, 2)
  assert.equal(saved.pinned, true)
  for (const theme of OFFERED_THEMES) {
    const head = themed(studio, theme)
    const params = editParams(row, { head, headRevision: saved.headRevision })
    assert.deepEqual(params.ui_meta?.[HEAD_KEY], storedHead(head))
    assert.deepEqual(params.ui_meta?.['hq-bot'], { extra: 3 })
    const after = apply(row, params)
    assert.deepEqual(toBot(after).head, parseHead(storedHead(head)))
    assert.equal(toBot(after).headRevision, 3)
    assert.deepEqual(Object.keys(editParams(after, { pinned: false, name: 'Renamed' }).ui_meta!), [
      'hermes-bots',
    ])
    assert.deepEqual(Object.keys(editParams(after, { photoData: null }).ui_meta!), ['hermes-bots'])
  }
  const unsafe = { ...robot, extra: 'discard me', seed: -50 }
  const encoded = editParams(row, { head: unsafe }).ui_meta![HEAD_KEY]
  assert.deepEqual(encoded, storedHead({ ...robot, seed: 1 }))
})

test('Mac shapes stay available, native defaults agree and Reset Face retires older choices', () => {
  const empty = { name: row.name, path: '' }
  assert.deepEqual(toBot(empty).head, studio)
  assert.deepEqual(
    toBot({ ...empty, ui_meta: { 'hermes-bots': { shape: 'blobatar', custom: true } } }).head,
    studio,
  )
  for (const meta of [
    { 'hq-bot': { shape: 'heart' } },
    { 'hermes-bots': { shape: 'squircle', custom: true } },
  ])
    assert.equal(toBot({ ...empty, ui_meta: meta }).head, undefined)
  const basic = apply(row, editParams(row, { head: null, shape: 'sun', headRevision: 2 }))
  assert.equal(toBot(basic).head, undefined)
  assert.equal(toBot(basic).shape, 'sun')
  assert.equal(toBot(basic).headRevision, 3)
  assert.deepEqual(toBot(apply(basic, editParams(basic, { head: null }))).head, studio)
  // iOS writes only dispatch-head, leaving hq-bot and hermes-bots untouched.
  const mobile = apply(basic, {
    ui_meta: { [HEAD_KEY]: storedHead(robot) },
    ui_meta_expected_revisions: { [HEAD_KEY]: 3 },
  })
  assert.deepEqual(toBot(mobile).head, robot)
  const reset = apply(mobile, {
    ui_meta: { [HEAD_KEY]: null },
    ui_meta_expected_revisions: { [HEAD_KEY]: 4 },
  })
  assert.deepEqual(toBot(reset).head, studio)
})

test('a stale draft, conflicting write or head change during retry never replaces a newer mobile face', async () => {
  for (const scenario of ['stale', 'conflict', 'retry']) {
    let current = structuredClone(row)
    let writes = 0
    const app = profiles((method, params) => {
      if (method === 'profiles.list') return { profiles: [current] }
      assert.equal(method, 'profiles.configure')
      writes++
      current = apply(current, params)
      return {
        applied: { ui_meta_conflicts: { [scenario === 'retry' ? 'hermes-bots' : HEAD_KEY]: { actual: 3 } } },
      }
    })
    await app.list()
    await assert.rejects(
      app.edit({
        profile: row.name,
        changes: { head: robot, headRevision: scenario === 'stale' ? 1 : 2, photoData: null },
      }),
      /changed.*face/,
    )
    assert.equal(writes, scenario === 'stale' ? 0 : 1)
  }
})

function pngHeader(size: number) {
  const header = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(header)
  header.writeUInt32BE(size, 16)
  header.writeUInt32BE(size, 20)
  return 'data:image/png;base64,' + header.toString('base64')
}

test('real photos take precedence and generated PNGs still use the animated face', async () => {
  for (const size of [160, 288]) assert.equal(isHeadMirror(pngHeader(size)), true)
  assert.equal(isHeadMirror(pngHeader(256)), false)
  assert.equal(isHeadMirror('data:image/png;base64,not-a-picture'), false)
  const photo = { ...row, has_avatar: true }
  assert.equal(toBot(photo).avatarRevision, '8:2') // No imageKind, still checked.
  const uploaded = apply(photo, editParams(photo, { photoData: pngHeader(256) }))
  assert.equal(toBot(uploaded).photo, true)
  assert.deepEqual(toBot(uploaded).head, toBot(row).head)
  assert.equal(toBot(uploaded).avatarRevision, '9:2')
  const calls: string[] = []
  const app = profiles((method, params) => {
    calls.push(method)
    if (method === 'profiles.list') return { profiles: [photo] }
    if (method === 'profiles.configure')
      return { applied: { ui_meta: true, ui_meta_revisions: apply(photo, params).ui_meta_revisions } }
    assert.deepEqual(params, { name: row.name, asset: 'avatar', clear: true })
    return { ok: true }
  })
  const switched = await app.edit({ profile: row.name, changes: { head: robot, headRevision: 2 } })
  assert.equal(switched.avatarRevision, undefined)
  assert.deepEqual(switched.head, robot)
  assert.deepEqual(calls, ['profiles.list', 'profiles.configure', 'profiles.set_asset'])
})

test('duplicate copies a themed face and a true native photo, never a generated mirror', async () => {
  for (const size of [256, 288, 0]) {
    const rows: CanonicalProfileRow[] = [{ ...row, has_avatar: true }]
    const assetWrites: unknown[] = []
    const app = profiles((method, params) => {
      if (method === 'profiles.list') return { profiles: rows }
      if (method === 'profiles.get_asset') return { found: true, data: pngHeader(size) }
      if (method === 'profiles.create') {
        rows.push({ name: 'copy', path: '/fixture/copy' })
        return { name: 'copy', ok: true }
      }
      if (method === 'profiles.configure') {
        rows[1] = apply(rows[1], params)
        return { applied: { ui_meta: true, ui_meta_revisions: rows[1].ui_meta_revisions } }
      }
      assert.equal(method, 'profiles.set_asset')
      assetWrites.push(params.data)
      return { ok: true }
    })
    const copy = await app.create({
      cloneFrom: row.name,
      id: 'copy',
      name: 'Copy',
      shape: 'blob',
      color: '#abcdef',
      photoData: size === 0 ? null : undefined,
    })
    assert.equal(copy.pendingSave, undefined)
    assert.deepEqual(copy.head, toBot(row).head)
    assert.equal(copy.headRevision, 1)
    assert.deepEqual(assetWrites, size === 256 ? [pngHeader(256)] : [])
  }
})

test('a failed appearance write keeps the created identity and permits a guarded retry', async () => {
  let created = 0
  let writes = 0
  const fresh = { name: 'drafts', path: '/fixture/drafts' }
  const app = profiles((method, params) => {
    if (method === 'profiles.create') {
      created++
      return { ...fresh, ok: true }
    }
    if (method === 'profiles.list') return { profiles: [fresh] }
    assert.equal(method, 'profiles.configure')
    if (++writes === 1) throw Error('Fixture offline')
    return { applied: { ui_meta: true, ui_meta_revisions: apply(fresh, params).ui_meta_revisions } }
  })
  const pending = await app.create({
    id: fresh.name,
    name: 'Drafts',
    shape: 'blob',
    color: '#abcdef',
    head: robot,
    photoData: null,
  })
  assert.equal(pending.pendingSave, 'appearance')
  assert.deepEqual(pending.head, robot)
  const saved = await app.edit({
    profile: pending.id,
    changes: { name: pending.name, head: pending.head, headRevision: pending.headRevision },
  })
  assert.deepEqual(saved.head, robot)
  assert.equal(saved.headRevision, 1)
  assert.equal(saved.pendingSave, undefined)
  assert.equal(created, 1)
  assert.equal(writes, 2)
})

test('OpenClaw local choices survive reload, reset and stay within one account', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hq-heads-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (raw: string) => Buffer.from(raw),
    decryptString: (data: Buffer) => data.toString(),
  }
  const bot = toBot({ name: row.name, path: '' })
  const first = new OpenClawProfiles(root, cipher)
  first.apply([bot])
  first.edit(bot.id, { head: robot, headRevision: 0 })
  const second = new OpenClawProfiles(root, cipher)
  assert.deepEqual(second.apply([bot])[0].head, robot)
  assert.throws(() => second.edit(bot.id, { head: studio, headRevision: 0 }), /changed.*face/)
  assert.equal(second.edit(bot.id, { head: null, shape: 'heart', headRevision: 1 }).head, undefined)
  assert.deepEqual(second.edit(bot.id, { head: null, headRevision: 2 }).head, studio)
  assert.deepEqual(new OpenClawProfiles(join(root, 'another'), cipher).apply([bot]), [bot])
})
