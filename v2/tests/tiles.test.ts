import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, realpath, rm, writeFile, readFile, mkdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {ArtifactGrants} from '../electron/artifactGrants'
import { Files } from '../electron/files'
import { versionFiles, tileDesign } from '../electron/tile-versions'
import { tileOperations } from '../electron/tiles'
import { tileName, tilePage, type Tile } from '../src/shared/tiles'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const key = 'hermes-hq-sync.pins'
const profile = 'studio'
const pin = (value: string): Tile => ({
  id: profile + '\u001f' + value,
  kind: 'file',
  label: 'report-of-the-week.html',
  value,
  profile,
  pinnedAt: 1,
  sessionId: 'studio-review',
  sessionTitle: 'Review',
})
function setup(pins: Tile[], files = new Files(''), grants?:ArtifactGrants) {
  const doc = {
    v: 1,
    at: 12,
    by: 'HQ',
    data: {
      pins,
      pages: [{ id: 'studio', name: 'Studio', symbol: 'briefcase' }],
      custom: 'kept',
    },
  }
  let conflict = false
  const saves: Record<string, any>[] = []
  const client = {
    request: async (method: string, params: Record<string, any>) => {
      if (method === 'profiles.list') {
        return {
          profiles: [
            { name: profile },
            {
              name: 'default',
              ui_meta: { [key]: structuredClone(doc), other: {} },
              ui_meta_revisions: { [key]: 17 },
            },
          ],
        }
      }
      assert.equal(method, 'profiles.configure')
      saves.push(params)
      if (conflict)
        return { ok: false, applied: { ui_meta_conflicts: { [key]: { expected: 17, actual: 18 } } } }
      Object.assign(doc, params.ui_meta[key])
      return { ok: true, applied: { ui_meta: true } }
    },
  } as unknown as GatewayClient
  const ops = tileOperations(
    {
      client: (profile) => {
        assert.equal(profile, 'default')
        return client
      },
    },
    files,grants,
  )
  return {
    ...ops,
    doc,
    saves,
    conflict: () => {
      conflict = true
    },
  }
}

test('HQ Tiles preserves native ownership, unknown fields, order and revisions while editing pages', async () => {
  const one = { ...pin('/one.html'), version: 3, jobId: 'weekly' }
  const two = pin('/two.html')
  const { tiles, doc, saves } = setup([one, two])
  const board = await tiles({ action: 'list' })
  assert.equal(tileName(board.pins[0]), 'Report of the Week')
  assert.equal(tilePage(board.pages, board.pins[0]), 'main')
  assert.equal(saves.length, 0)
  const edit = await tiles({
    action: 'edit',
    at: board.at,
    id: one.id,
    page: 'studio',
    size: 'banner',
    title: 'Weekly recap',
  })
  assert.equal(edit.pins[0].title, 'Weekly recap')
  assert.deepEqual(edit.pins[0], { ...one, page: 'studio', title: 'Weekly recap', size: 'banner' })
  assert.deepEqual(edit.pages, [
    { id: 'main', name: 'Main' },
    { id: 'studio', name: 'Studio', symbol: 'briefcase' },
  ])
  assert.equal(doc.data.custom, 'kept')
  assert.equal(saves[0].name, 'default')
  assert.deepEqual(Object.keys(saves[0].ui_meta), [key])
  assert.deepEqual(saves[0].ui_meta_expected_revisions, { [key]: 17 })
  const removed = await tiles({ action: 'removePage', at: edit.at, id: 'studio' })
  assert.equal(removed.pins[0].page, undefined)
  const moved = await tiles({ action: 'move', at: removed.at, id: one.id, target: two.id })
  assert.deepEqual(
    moved.pins.map((p) => p.id),
    [two.id, one.id],
  )
  await assert.rejects(tiles({ action: 'removePage', at: moved.at, id: 'main' }), /permanent/)
})

test('HQ Tiles rejects stale, unauthorized, malformed and oversized pin writes', async () => {
  const { tiles, doc, saves, conflict } = setup([])
  const request = {
    action: 'pin',
    profile,
    at: doc.at,
    value: 'https://example.org',
    link: true,
    title: 'Site',
    page: 'main',
    size: 'small',
  } as const
  await assert.rejects(tiles({ ...request, at: 11 }), /another device/)
  await assert.rejects(tiles({ ...request, profile: 'room:fake' }), /available Bot/)
  await assert.rejects(tiles({ ...request, value: 'file:///other.html' }), /http/)
  await assert.rejects(tiles({ ...request, value: 'https://owner:example@demo.example' }), /http/)
  await assert.rejects(tiles({ ...request, value: '/unselected.html', link: false }), /Select/)
  doc.data.custom = 'a'.repeat(60000)
  await assert.rejects(tiles(request), /too large/)
  doc.data.custom = ''
  doc.v = 2
  await assert.rejects(tiles(request), /format/)
  doc.v = 1
  assert.equal(saves.length, 0)
  conflict()
  await assert.rejects(tiles(request), /another device/)
  assert.equal(saves.length, 1)
  assert.equal(doc.data.pins.length, 0)
})

test('tile previews resolve saved profile and ID only, leaving chat file permissions alone', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tiles-test-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = pin(join(root, 'report.html')),
    alias = pin(join(root, 'alias.html')),
    text = pin(join(root, 'note.txt'))
  await writeFile(file.value, '<p>Ready</p>')
  await writeFile(text.value, 'Note')
  await symlink(text.value, alias.value)
  const files = new Files(root)
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (data: Buffer) => data.toString(),
  }
  const grants = new ArtifactGrants(root, cipher, () => 'Studio')
  const { tiles, tilePreview } = setup([file, alias, text], files, grants)
  await assert.rejects(tilePreview(file), /saved file/)
  const board = await tiles({ action: 'list' })
  await assert.rejects(tilePreview({ profile: 'other', id: file.id }), /saved file/)
  await assert.rejects(tilePreview(alias), /regular local/)
  await assert.rejects(tilePreview(text), /Select/)
  // Synced .html pins without a local grant or confirmation cannot bypass authorization.
  await assert.rejects(tilePreview(file), /Select/)
  const commit = await grants.prepare(file, file.value)
  commit?.()
  assert.equal((await tilePreview(file)).data, '<p>Ready</p>')
  await assert.rejects(files.inspect(file.value), /Select/)
  await tiles({ action: 'unpin', at: board.at, id: file.id })
  await assert.rejects(tilePreview(file), /saved file/)
})

test('a pinned chat report reopens with an empty conversation, respects local ownership and revokes on unpin',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'report-access-')))
  t.after(()=>rm(root,{recursive:true,force:true}))
  const file=pin(join(root,'Friday report.txt'))
  const cipher={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s),decryptString:(data:Buffer)=>data.toString()}
  const owner={root:'Studio'}
  const grants=()=>new ArtifactGrants(root,cipher,()=>owner.root)
  await writeFile(file.value,'Caption review')
  const files=new Files(root)
  const first=setup([],files,grants())
  await files.pick(file.value)
  const board=await first.tiles({action:'pin',profile,page:'main',size:'small',title:'',value:file.value,link:false,at:12,sessionId:'work'})
  const clean=new Files(root)
  const second=setup(board.pins,clean,grants())
  await second.tiles({action:'list'})
  await assert.rejects(clean.inspect(file.value),/Select/)
  assert.equal((await second.tilePreview(file)).data,'Caption review')
  owner.root='Other owner'
  await assert.rejects(second.tilePreview(file),/Select/)
  owner.root='Studio'
  await writeFile(file.value,'Refreshed')
  assert.equal((await second.tilePreview(file)).data,'Refreshed')
  const again=setup([{...board.pins[0],pinnedAt:1}],clean,grants())
  await again.tiles({action:'list'})
  await assert.rejects(again.tilePreview(file),/Select/)
  await rm(file.value)
  await writeFile(file.value,'Replacement')
  await assert.rejects(second.tilePreview(file),/changed/)
  await second.tiles({action:'unpin',at:12,id:file.id})
  assert.equal(await readFile(file.value,'utf8'),'Replacement')
  const restored=setup(board.pins,clean,grants())
  await restored.tiles({action:'list'})
  await assert.rejects(restored.tilePreview(file),/Select/)
})

test('page icons, ordering and job assignment preserve profile, pin and page metadata', async () => {
  const item = pin('/report.html')
  const { tiles } = setup([item])
  const first = await tiles({ action: 'page', name: 'Budget', symbol: 'dollarsign.circle.fill', at: 12 })
  const added = first.pages[2]
  assert.equal(added.symbol, 'dollarsign.circle.fill')
  const moved = await tiles({ action: 'movePage', id: added.id, target: 'studio', at: first.at })
  assert.deepEqual(
    moved.pages.map((p) => p.name),
    ['Main', 'Budget', 'Studio'],
  )
  await assert.rejects(tiles({ action: 'movePage', id: added.id, target: 'main', at: moved.at }), /permanent/)
  await assert.rejects(
    tiles({ action: 'page', id: added.id, name: 'Budget', symbol: 'invalid', at: moved.at }),
    /available page icon/,
  )
  const renamed = await tiles({ action: 'page', id: 'studio', name: 'Office', at: moved.at })
  assert.equal(renamed.pages[2].symbol, 'briefcase')
  const linked = await tiles({ action: 'job', id: item.id, jobId: 'a82bfe121', at: renamed.at })
  assert.deepEqual(linked.pins, [{ ...item, jobId: 'a82bfe121' }])
  const removed = await tiles({ action: 'job', id: item.id, at: linked.at })
  assert.deepEqual(removed.pins, [item])
  await assert.rejects(
    tiles({ action: 'job', id: item.id, jobId: '../../other', at: removed.at }),
    /existing schedule/,
  )
})

test('keeping a version never asks, records why, and ignores a data refresh', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-tile-keep-')))
  const path = join(root, 'brief.html')
  const never = async () => assert.fail('A kept version must not ask.')
  const keep = (kind: 'made' | 'changed' | 'outside', what?: string) =>
    versionFiles(path, { profile, id: 'tile', action: 'keep', kind, what }, never)
  try {
    const page = (title: string, count: number) =>
      '<p>' + title + '</p><script type="application/json">{"count":' + count + '}</script>'
    await writeFile(path, page('Brief', 1))
    assert.deepEqual((await keep('outside')).versions.map((v) => v.kind), ['first'])
    await writeFile(path, page('Brief', 2))
    assert.equal((await keep('changed', 'More')).versions.length, 1)
    // A field another client added survives the next write.
    const index = join(root, 'brief.versions', 'versions.json')
    const saved = JSON.parse(await readFile(index, 'utf8'))
    saved.versions[0].later = 'kept'
    await writeFile(index, JSON.stringify({ ...saved, more: 1 }))
    await writeFile(path, page('Totals', 2))
    const changed = await keep('changed', '  Show totals  ')
    assert.equal(changed.current, 2)
    assert.equal(changed.changed, false)
    assert.equal(changed.versions[1].kind, 'changed')
    assert.equal(changed.versions[1].what, 'Show totals')
    const after = JSON.parse(await readFile(index, 'utf8'))
    assert.equal(after.more, 1)
    assert.equal(after.versions[0].later, 'kept')
    assert.equal(await readFile(join(root, 'brief.versions', 'v1.html'), 'utf8'), page('Brief', 1))
    await writeFile(path, '<h1>By hand</h1>')
    assert.equal('what' in (await keep('outside')).versions[2], false)
    await assert.rejects(keep('other' as never), /verified/)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})

test('tile versions preserve native design semantics and reject stale restores, tampering and symlinks', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-tile-version-')))
  const path = join(root, 'brief.html')
  const folder = join(root, 'brief.versions')
  const base = { profile, id: 'tile' }
  const yes = async () => true
  const list = () => versionFiles(path, { ...base, action: 'list' }, yes)
  try {
    const html = '<p>Brief</p> <script type="application/json">{"count":1}</script>'
    const refreshed = html.replace('count":1', 'count":2')
    assert.equal(tileDesign(html), tileDesign(refreshed))
    await writeFile(path, html)
    const start = await list()
    assert.equal(start.versions.length, 0)
    await versionFiles(path, { ...base, action: 'save', expected: start.revision }, async () => false)
    assert.deepEqual(await list(), start)
    const first = await versionFiles(path, { ...base, action: 'save', expected: start.revision }, yes)
    assert.equal(first.current, 1)
    await writeFile(path, refreshed)
    assert.equal((await list()).changed, false)
    await writeFile(path, '<section>Revised</section>')
    await assert.rejects(
      versionFiles(path, { ...base, action: 'save', expected: first.revision }, yes),
      /changed/,
    )
    const preview = await versionFiles(
      path,
      { ...base, action: 'preview', number: 1, expected: (await list()).revision },
      yes,
    )
    assert.equal(preview.html, html)
    const restore = {
      ...base,
      action: 'restore' as const,
      number: 1,
      digest: preview.digest!,
      expected: preview.revision,
    }
    await assert.rejects(versionFiles(path, { ...restore, digest: 'forged' }, yes), /changed/)
    const restored = await versionFiles(path, restore, yes)
    assert.equal(restored.current, 1)
    assert.equal(restored.versions.length, 2)
    assert.equal(await readFile(path, 'utf8'), html)
    assert.equal(await readFile(join(folder, 'v2.html'), 'utf8'), '<section>Revised</section>')
    await writeFile(join(folder, 'v1.html'), '<p>unexpected</p>')
    await assert.rejects(
      versionFiles(path, { ...base, action: 'preview', number: 1, expected: restored.revision }, yes),
      /verified/,
    )
    await rm(folder, { recursive: true })
    await mkdir(join(root, 'other'))
    await symlink(join(root, 'other'), folder)
    await assert.rejects(list(), /verified/)
    assert.equal(await readFile(path, 'utf8'), html)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
