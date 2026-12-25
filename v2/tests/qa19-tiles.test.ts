import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ArtifactGrants } from '../electron/artifactGrants'
import { Files } from '../electron/files'
import { tileOperations } from '../electron/tiles'
import { tileDesign, versionFiles, type VersionStore } from '../electron/tile-versions'
import { dashboardFile, parseDashboard } from '../src/shared/dashboard'
import { tileReference, tileSource, type Tile, type TilePage } from '../src/shared/tiles'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const pinsKey = 'hermes-hq-sync.pins'
const pages = [
  { id: 'main', name: 'Main' },
  { id: 'work', name: 'Work' },
]
function filePin(value: string, page?: string): Tile {
  return {
    id: 'studio\u001f' + value,
    profile: 'studio',
    pinnedAt: 1,
    label: 'Workshop',
    kind: 'file',
    size: 'small',
    value,
    page,
    sessionId: 'studio-main',
    sessionTitle: 'Workshop',
  }
}

function gateway(pins: Tile[]) {
  type Document = { v: number; at: number; data: { pins: Tile[]; pages: TilePage[] } }
  let document: Document = { v: 1, at: 20, data: { pins, pages: structuredClone(pages) } }
  let revision = 1
  let hidden = false
  const connect = (grants?: ArtifactGrants, files = new Files(''), confirm?: () => Promise<boolean>) => {
    const client = {
      async request(method: string, params: Record<string, any>) {
        if (method === 'profiles.list')
          return {
            profiles: [
              {
                name: 'default',
                ui_meta: { [pinsKey]: structuredClone(document) },
                ui_meta_revisions: { [pinsKey]: revision },
              },
              { name: 'studio', ui_meta: { 'hermes-bots': { hidden } } },
            ],
          }
        assert.equal(method, 'profiles.configure')
        if (params.ui_meta_expected_revisions[pinsKey] !== revision)
          return { ok: false, applied: { ui_meta_conflicts: { [pinsKey]: true } } }
        document = structuredClone(params.ui_meta[pinsKey])
        revision++
        return { ok: true, applied: { ui_meta: true, ui_meta_revisions: { [pinsKey]: revision } } }
      },
    } as unknown as GatewayClient
    return tileOperations(
      { client: () => client },
      files,
      grants,
      undefined,
      undefined,
      undefined,
      undefined,
      confirm,
    )
  }
  return {
    connect,
    data: () => document.data,
    hide: () => {
      hidden = true
    },
    rename(name: string) {
      document.data.pages[0] = { ...document.data.pages[0], name }
      revision++
    },
  }
}

test('a newer gateway revision wins even if the other client reused the dashboard timestamp', async () => {
  const server = gateway([])
  const { tiles } = server.connect()
  const original = await tiles({ action: 'list' })
  server.rename('Other studio')
  const rename = {
    action: 'page',
    id: 'main',
    name: 'Here',
    at: original.at,
    expectedRevision: original.revision,
  } as const
  await assert.rejects(tiles(rename), /another device/)
  const current = await tiles({ action: 'list' })
  assert.equal(current.pages[0].name, 'Other studio')
  const updated = await tiles({ ...rename, expectedRevision: current.revision })
  assert.equal(updated.pages[0].name, 'Here')
  assert.notEqual(current.revision, updated.revision)
})

test('independent readers preserve native order, undo placement and reject stale writes', async () => {
  const moving = { ...filePin('/studio/brief.html'), version: 7, chatAt: 15 }
  const existing = filePin('/studio/agenda.html', 'work')
  const untouched = filePin('/studio/notes.html')
  const server = gateway([moving, existing, untouched])
  const first = server.connect()
  const second = server.connect()
  const stale = await second.tiles({ action: 'list' })
  const edit = { action: 'edit', id: moving.id, page: 'work', size: 'large', title: 'Brief' } as const
  const saved = await first.tiles({ ...edit, at: (await first.tiles({ action: 'list' })).at })
  assert.deepEqual(
    saved.pins.map((p) => p.id),
    [existing.id, moving.id, untouched.id],
  )
  assert.deepEqual(saved.pins[1], { ...moving, title: 'Brief', size: 'large', page: 'work' })
  await assert.rejects(second.tiles({ action: 'unpin', id: moving.id, at: stale.at }), /another device/)
  const undo = { ...edit, at: saved.at, page: 'main', title: '', size: 'small', restoreIndex: 0 } as const
  await first.tiles(undo)
  assert.deepEqual(
    (await second.tiles({ action: 'list' })).pins.map((p) => p.id),
    [moving.id, existing.id, untouched.id],
  )
  assert.deepEqual(Object.keys(server.data()).sort(), ['pages', 'pins'])
})

test('a background board read cannot retarget an already mounted preview to another file', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'qa19-read-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const first = filePin(join(dir, 'first.html'))
  const second = filePin(join(dir, 'second.html'))
  await writeFile(first.value, '<h1>First</h1>')
  await writeFile(second.value, '<h1>Second</h1>')
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (data: Buffer) => data.toString(),
  }
  const grants = new ArtifactGrants(dir, cipher, () => 'Studio')
  const commit = await grants.prepare(first, first.value)
  commit?.()
  const server = gateway([first])
  const desktop = server.connect(grants)
  await desktop.tiles({ action: 'list' })
  const preview = tileReference(first)
  assert.equal((await desktop.tilePreview(preview)).data, '<h1>First</h1>')
  server.data().pins[0] = { ...second, id: first.id }
  const reloaded = await desktop.tiles({ action: 'list' })
  await assert.rejects(desktop.tilePreview(preview), /changed/)
  await assert.rejects(desktop.tileVersions({ ...preview, action: 'list' }), /changed/)
  const stale = { ...preview, at: reloaded.at }
  await assert.rejects(desktop.tiles({ ...stale, action: 'version', version: 2 }), /another device/)
  await assert.rejects(
    desktop.tiles({ ...stale, action: 'chat', sessionId: 'studio-revision', sessionTitle: 'Change' }),
    /another device/,
  )
  assert.deepEqual(server.data().pins[0], { ...second, id: first.id })
  server.hide()
  const board = await desktop.tiles({ action: 'list' })
  assert.equal(board.pins.length, 1)
  await assert.rejects(desktop.tilePreview(board.pins[0]), /saved file|unavailable/)
  await assert.rejects(
    desktop.tiles({ action: 'job', id: first.id, jobId: 'daily', at: board.at }),
    /available Bot/,
  )
})

test('versions kept together land in order and name the one that shows on the pin', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'qa19-keep-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const pin = filePin(join(dir, 'visits.html'))
  await writeFile(pin.value, '<h1>Visits</h1>')
  const server = gateway([pin])
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (data: Buffer) => data.toString(),
  }
  const grants = new ArtifactGrants(dir, cipher, () => 'owner')
  ;(await grants.prepare(pin, pin.value))!()
  const desktop = server.connect(grants)
  await desktop.tiles({ action: 'list' })
  const ref = { ...tileReference(pin), action: 'keep' } as const
  const [before, after] = await Promise.all([
    desktop.tileVersions({ ...ref, kind: 'outside' }),
    desktop.tileVersions({ ...ref, kind: 'changed', what: 'Nothing new' }),
  ])
  assert.deepEqual([before.current, after.current, after.versions.length], [1, 1, 1])
  assert.equal(server.data().pins[0].version, 1)
  await writeFile(pin.value, '<h1>Visits by day</h1>')
  await desktop.tileVersions({ ...ref, kind: 'changed', what: 'By day' })
  assert.equal(server.data().pins[0].version, 2)
  await assert.rejects(
    desktop.pageVersions({ profile: 'studio', id: pin.value, action: 'keep', kind: 'made' }),
    /saved file tile/,
  )
})

test('a version kept while its tile moves to a new chat is still named on the pin', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'qa19-moved-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const pin = { ...filePin(join(dir, 'visits.html')), version: 4 }
  await writeFile(pin.value, '<h1>Visits</h1>')
  const server = gateway([pin])
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (data: Buffer) => data.toString(),
  }
  const grants = new ArtifactGrants(dir, cipher, () => 'owner')
  const files = new Files(dir)
  files.track(
    [{ id: 'made', role: 'assistant', time: 1, text: '', files: [{ path: pin.value }] }] as never,
    undefined,
    pin.profile,
    pin.sessionId!,
  )
  const desktop = server.connect(grants, files)
  const board = await desktop.tiles({ action: 'list' })
  // The first copy is held back until the move to the new chat is saved.
  const validate = files.validate.bind(files)
  let moved!: () => void
  const move = new Promise<void>((done) => (moved = done))
  files.validate = async (...args) => {
    await move
    return validate(...args)
  }
  const ref = { ...tileReference(pin), action: 'keep' } as const
  const keeping = desktop.tileVersions({ ...ref, kind: 'changed', what: 'By day' })
  await desktop.tiles({
    action: 'chat',
    id: pin.id,
    expectedSource: tileSource(pin),
    sessionId: 'studio-revision',
    sessionTitle: 'Change',
    at: board.at,
    expectedRevision: board.revision,
  })
  moved()
  assert.equal((await keeping).current, 1)
  assert.equal(server.data().pins[0].version, 1)
  assert.equal(server.data().pins[0].sessionId, 'studio-revision')
  // A tile pinned again in its place is another tile.
  server.data().pins[0].pinnedAt++
  await desktop.tiles({ action: 'list' })
  await assert.rejects(desktop.tileVersions({ ...ref, kind: 'outside' }), /This tile changed/)
})

test('a page its Bot rewrote keeps its version by itself, and its preview still needs a new choice', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'qa19-rewrite-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const pin = filePin(join(dir, 'visits.html'))
  await writeFile(pin.value, '<h1>Visits</h1>')
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (data: Buffer) => data.toString(),
  }
  const grants = new ArtifactGrants(dir, cipher, () => 'owner')
  ;(await grants.prepare(pin, pin.value))!()
  const files = new Files(dir)
  let asked = 0
  const desktop = gateway([pin]).connect(grants, files, async () => {
    asked++
    return false
  })
  await desktop.tiles({ action: 'list' })
  const ref = { ...tileReference(pin), action: 'keep' } as const
  await desktop.tileVersions({ ...ref, kind: 'outside' })
  // Hermes writes a new file and moves it over the old one.
  await writeFile(pin.value + '.new', '<h1>Visits by day</h1>')
  await rename(pin.value + '.new', pin.value)
  await assert.rejects(desktop.tileVersions({ ...ref, kind: 'changed' }), /This file changed/)
  files.track(
    [{ id: 'done', role: 'assistant', time: 1, text: '', files: [{ path: pin.value }] }] as never,
    undefined,
    pin.profile,
    'other-chat',
  )
  const kept = await desktop.tileVersions({ ...ref, kind: 'changed', what: 'By day' })
  assert.deepEqual(
    kept.versions.map((v) => v.kind),
    ['first', 'changed'],
  )
  await assert.rejects(desktop.tilePreview(tileReference(pin)), /This file changed/)
  assert.equal(asked, 0)
})

test('native and desktop copies of generated HTML can be previewed and restored across a data refresh', async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'qa19-history-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, 'review.html')
  const folder = join(dir, 'review.versions')
  await mkdir(folder)
  const generated = (value: number) =>
    dashboardFile(parseDashboard(JSON.stringify({ kind: 'metric', title: 'Visits', value })), 'Visits')
  const original = generated(5)
  // Native TileVersionFiles.designHash removes JSON but keeps the static fallback.
  const nativeMarkup = original.replace(
    /<script[^>]+>.*?<\/script>/,
    '<script type="application/json"></script>',
  )
  const native = createHash('sha256').update(nativeMarkup).digest('hex').slice(0, 20)
  assert.notEqual(native, tileDesign(original))
  const first = { number: 1, kind: 'made', at: 100, file: 'v1.html', design: native, what: 'Count visits' }
  await writeFile(join(folder, 'v1.html'), original)
  await writeFile(join(folder, 'versions.json'), JSON.stringify({ current: 1, versions: [first] }))
  const ref = { profile: 'studio', id: 'visits' }
  const confirm = async () => true
  const list = () => versionFiles(path, { ...ref, action: 'list' }, confirm)
  await writeFile(path, original)
  assert.equal((await list()).changed, false)
  await writeFile(path, generated(8))
  assert.equal((await list()).changed, false)
  const revised = '<h1>Workshop</h1>'
  await writeFile(path, revised)
  const current = await list()
  assert.equal(current.changed, true)
  const preview = await versionFiles(
    path,
    { ...ref, action: 'preview', number: 1, expected: current.revision },
    confirm,
  )
  assert.equal(preview.html, original)
  const restore = {
    ...ref,
    action: 'restore',
    number: 1,
    expected: current.revision,
    digest: preview.digest!,
  } as const
  const restored = await versionFiles(path, restore, confirm)
  assert.equal(restored.current, 1)
  assert.deepEqual(restored.versions[0], first)
  assert.equal(restored.versions[1].number, 2)
  assert.equal(await readFile(join(folder, 'v2.html'), 'utf8'), revised)
  assert.equal(await readFile(path, 'utf8'), original)
  await assert.rejects(versionFiles(path, restore, confirm), /changed/)
  // Losing a native copy must leave other, intact history accessible.
  await rm(join(folder, 'v1.html'))
  await writeFile(path, generated(9))
  const available = await list()
  assert.equal(available.changed, true)
  const earlier = await versionFiles(
    path,
    { ...ref, action: 'preview', number: 2, expected: available.revision },
    confirm,
  )
  assert.equal(earlier.html, revised)
  const saved = await versionFiles(path, { ...ref, action: 'save', expected: available.revision }, confirm)
  await writeFile(path, generated(12))
  assert.equal((await list()).changed, false)
  assert.equal(saved.versions.at(-1)?.design, tileDesign(generated(9)))
})

test('a failed restore keeps the exact current version even when designs repeat', async () => {
  const path = '/studio/proof.html'
  const dir = '/studio/proof.versions'
  const index = join(dir, 'versions.json')
  const first = '<h2>Draft</h2>'
  const current = '<strong>Proof</strong>'
  const versions = [first, current, current].map((html, i) => ({
    number: i + 1,
    file: 'v' + (i + 1) + '.html',
    design: tileDesign(html),
    at: i + 1,
    kind: 'outside',
  }))
  const files = new Map([
    [path, current],
    [join(dir, 'v1.html'), first],
    [index, JSON.stringify({ current: 3, versions })],
  ])
  const storage: VersionStore = {
    join,
    async read(file) {
      return files.get(file)
    },
    async folder(folder) {
      return folder === dir
    },
    async exists(file) {
      return files.has(file)
    },
    async write(file, text, previous) {
      assert.equal(files.get(file), previous)
      if (file === path) throw Error('Simulated write failure')
      files.set(file, text)
    },
  }
  const ref = { id: 'proof', profile: 'studio' }
  const confirm = async () => true
  const list = () => versionFiles(path, { ...ref, action: 'list' }, confirm, storage)
  const expected = (await list()).revision
  const preview = await versionFiles(
    path,
    { ...ref, action: 'preview', number: 1, expected },
    confirm,
    storage,
  )
  const restore = { ...ref, action: 'restore', number: 1, expected, digest: preview.digest! } as const
  await assert.rejects(versionFiles(path, restore, confirm, storage), /Simulated write failure/)
  assert.equal((await list()).current, 3)
  assert.equal(files.get(path), current)
})
