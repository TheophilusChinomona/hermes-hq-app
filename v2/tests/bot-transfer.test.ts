import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archiveList, BotTransfer, runId, savedGateway, transferOffer, unlessLocked, type ArchiveList, type TransferEnd } from '../electron/botTransfer'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { nameProblem, suggestNames, transferRunning } from '../src/shared/botTransfer'

type Call = Parameters<TransferEnd>[0]
const size = 9 * 1024 * 1024
const archive = '/Users/me/.hermes/backups/transfer-profiles-demo.tar'
const upload = 'a1'.repeat(12)
const timing = { sleep: async () => {} }
const address = 'https://studio.agents.example.com'
const body = (q: Call) => q.body as Record<string, any>
const instead = Symbol()

/** Two gateways that hold bytes the way Hermes does. A hook can answer, or fail, first. */
function gateways(hook: (side: 'here' | 'there', q: Call) => unknown = () => instead) {
  const calls: { side: string; path: string; body?: any }[] = []
  let received = 0, run = ''
  const answer = async (side: 'here' | 'there', q: Call): Promise<any> => {
    calls.push({ side, path: q.path, body: q.body })
    const early = await hook(side, q)
    if (early !== instead) return early
    if (side === 'here')
      switch (q.path) {
        case '/api/ops/transfer/profiles': return { names: ['default', 'herald', 'ivy'], host: 'desk' }
        case '/api/profiles': return { profiles: [{ name: 'default', display_name: 'Otto' }, { name: 'herald' }, { name: 'ivy' }] }
        case '/api/ops/transfer/pack': return { archive, size, profiles: [{ name: 'ivy', sign_ins: ['anthropic'] }] }
        case '/api/ops/transfer/pack/discard': return { ok: true }
        case '/api/ops/backup/chunk': {
          const at = Number(q.query!.offset), length = Math.min(Number(q.query!.length), size - at)
          return { data: Buffer.alloc(length, 7).toString('base64'), offset: at, size, done: at + length >= size }
        }
      }
    switch (q.path) {
      case '/api/status': return { profile_import: 1, config_file_tooling: true }
      case '/api/ops/transfer/chunk': {
        const { offset, data } = body(q)
        if (offset > received) throw new GatewayHttpError(409, 'offset_gap: received ' + received)
        received = Math.max(received, offset + Buffer.byteLength(data, 'base64'))
        return { upload_id: upload, received }
      }
      case '/api/ops/transfer/profiles':
        if (q.method !== 'POST') return { names: ['default', 'herald'] }
        assert.equal(received, body(q).size)
        run = runId(body(q).request_key)
        return { ok: true, action_id: run }
      case '/api/ops/transfer/profiles/status':
        if (q.query!.action_id !== run) throw new GatewayHttpError(404)
        return {
          running: false, exit_code: 0, interrupted: false,
          result: { created: [{ name: 'ivy' }], failed: [{ name: 'herald-desk', error: 'Name taken' }], messaging_off: { ivy: ['Telegram'] }, routines_paused: { ivy: 2 } },
        }
      case '/api/ops/transfer/profiles/undo':
        assert.equal(body(q).action_id, run)
        return { ok: true, removed: ['ivy'], failed: [] }
    }
    throw new GatewayHttpError(404)
  }
  return {
    calls,
    here: ((q) => answer('here', q)) as TransferEnd,
    there: ((q) => answer('there', q)) as TransferEnd,
    paths: (side: string) => calls.filter((c) => c.side === side).map((c) => c.path),
    discards: () => calls.filter((c) => c.path.endsWith('/discard')),
    lose: (bytes: number) => { received = bytes },
  }
}
const finish = async (copy: BotTransfer) => {
  while (transferRunning(copy.job)) await new Promise((r) => setImmediate(r))
  return copy.job!
}
const ivy = [{ id: 'ivy', name: 'ivy' }]

test('suggested names stay free, keep a bot’s own name when they can, and never collide', () => {
  const bots = [{ id: 'default', name: 'Ivy' }, { id: 'ivy', name: 'Ivy' }, { id: 'herald', name: 'Herald' }, { id: 'test', name: 'Test' }]
  const names = suggestNames(bots, ['default', 'Herald'], 'desk')
  assert.deepEqual(names, { default: 'ivy-2', ivy: 'ivy', herald: 'herald-desk', test: 'test-desk' })
  assert.equal(nameProblem('Ivy', ['Ivy'], []), 'invalid')
  assert.equal(nameProblem('default', ['default'], []), 'invalid')
  assert.equal(nameProblem('ivy', ['ivy'], ['Ivy']), 'taken')
  assert.equal(nameProblem('ivy', ['ivy', 'ivy'], []), 'duplicate')
  assert.equal(nameProblem('ivy', ['ivy'], []), undefined)
})

test('a copy sends every byte, reports what arrived, deletes the archive and can be undone', async () => {
  const g = gateways()
  const copy = new BotTransfer(g.here, timing)
  await copy.start(address, g.there, ivy)
  await assert.rejects(copy.start(address, g.there, ivy), /current copy/)
  const job = await finish(copy)
  assert.deepEqual(job, {
    address, phase: 'done', progress: 1, created: ['ivy'], failed: [{ name: 'herald-desk', error: 'Name taken' }],
    messagingOff: ['ivy'], routinesPaused: 2, signIns: [{ name: 'ivy', providers: ['anthropic'] }], undo: 'ready',
  })
  const start = g.calls.find((c) => c.side === 'there' && c.path.endsWith('/profiles') && c.body)!.body
  assert.deepEqual([start.profiles, start.size, start.upload_id], [[{ archive_root: 'ivy', name: 'ivy' }], size, upload])
  assert.deepEqual(g.discards().map((c) => [c.side, c.body]), [['here', { archive }]])
  assert.ok(!JSON.stringify(job).includes('/Users/me'))
  await copy.undo()
  assert.deepEqual([copy.job!.created, copy.job!.undo], [[], 'done'])
  await assert.rejects(copy.undo(), /nothing to undo/)
})

test('a gap or a dropped connection resumes, and a lost start is followed by its own id', async () => {
  let dropped = false, gap = false, starts = 0
  const keys = new Set<string>()
  const g = gateways(async (side, q) => {
    if (side === 'here' && q.path.endsWith('/backup/chunk') && !dropped) {
      dropped = true
      throw new GatewayHttpError(0)
    }
    if (side === 'there' && q.path.endsWith('/transfer/chunk') && body(q).offset === 4 * 1024 * 1024 && !gap) {
      gap = true
      g.lose(1000)
    }
    if (side === 'there' && q.path === '/api/ops/transfer/profiles' && q.method === 'POST') {
      keys.add(body(q).request_key)
      if (++starts === 1) throw new GatewayHttpError(0)
    }
    return instead
  })
  const copy = new BotTransfer(g.here, timing)
  await copy.start(address, g.there, ivy)
  assert.equal((await finish(copy)).phase, 'done')
  assert.ok(g.calls.some((c) => c.path.endsWith('/transfer/chunk') && c.body.offset === 1000))
  assert.deepEqual([starts, keys.size, g.discards().length], [2, 1, 1])
})

test('the archive is deleted when the copy fails or is stopped, and nothing is added', async () => {
  const full = gateways((side, q) => {
    if (side === 'there' && q.path.endsWith('/transfer/chunk')) throw new GatewayHttpError(413, 'The backup is too large to transfer')
    return instead
  })
  const failed = new BotTransfer(full.here, timing)
  await failed.start(address, full.there, ivy)
  const job = await finish(failed)
  assert.deepEqual([job.phase, job.error, job.undo, full.discards().length], ['failed', 'The backup is too large to transfer', undefined, 1])
  let copy!: BotTransfer
  const stopping = gateways((side, q) => {
    if (side === 'there' && q.path.endsWith('/transfer/chunk')) copy.cancel()
    return instead
  })
  copy = new BotTransfer(stopping.here, timing)
  await copy.start(address, stopping.there, ivy)
  assert.equal((await finish(copy)).phase, 'cancelled')
  assert.equal(stopping.discards().length, 1)
  assert.ok(!stopping.calls.some((c) => c.side === 'there' && c.path.endsWith('/profiles') && c.body))
})

test('a run that breaks off keeps Undo for the bots it added, and a lost connection keeps it too', async () => {
  const broken = gateways((_, q) => q.path.endsWith('/status') && q.query
    ? { running: false, interrupted: true, exit_code: null, result: { created: [{ name: 'ivy' }] } } : instead)
  const copy = new BotTransfer(broken.here, timing)
  await copy.start(address, broken.there, ivy)
  const job = await finish(copy)
  assert.deepEqual([job.phase, job.undo, job.created], ['failed', 'ready', ['ivy']])
  assert.match(job.error!, /stopped before/)
  const lost = gateways((_, q) => {
    if (q.path.endsWith('/status') && q.query) throw new GatewayHttpError(0)
    return instead
  })
  const other = new BotTransfer(lost.here, timing)
  await other.start(address, lost.there, ivy)
  assert.deepEqual([(await finish(other)).phase, other.job!.undo], ['failed', 'ready'])
})

test('older gateways, taken names and unknown bots are refused before anything is packed', async () => {
  const old = gateways((side, q) => (side === 'there' && q.path === '/api/status' ? {} : instead))
  assert.match((await transferOffer(old.here, old.there)).problem!, /Update Hermes on this hosted agent/)
  assert.deepEqual(old.paths('here'), [])
  const before = gateways((side, q) => {
    if (side === 'here' && q.path.startsWith('/api/ops/transfer')) throw new GatewayHttpError(404)
    return instead
  })
  assert.match((await transferOffer(before.here, before.there)).problem!, /this window’s gateway/)
  const g = gateways()
  const copy = new BotTransfer(g.here, timing)
  await assert.rejects(copy.start(address, g.there, [{ id: 'ivy', name: 'herald' }]), /already used/)
  await assert.rejects(copy.start(address, g.there, [{ id: 'wren', name: 'wren' }]), /changed/)
  await assert.rejects(copy.start(address, g.there, []), /at least one/)
  assert.equal(copy.job, undefined)
  assert.ok(!g.paths('here').includes('/api/ops/transfer/pack'))
})

test('the hosted agent is always asked about its own default profile, and explains a refusal', async () => {
  const seen: string[] = []
  const end = savedGateway(async (path, init) => {
    seen.push(init?.method + ' ' + path)
    return path.includes('chunk') ? Response.json({ detail: { code: 'offset_gap', received: 5, message: 'offset_gap: received 5' } }, { status: 409 }) : Response.json({ ok: true })
  })
  await end({ path: '/api/status' })
  await assert.rejects(end({ path: '/api/ops/transfer/chunk', method: 'POST', body: {} }), (e: GatewayHttpError) => e.status === 409 && e.message === 'offset_gap: received 5')
  assert.deepEqual(seen, ['GET /api/status?profile=default', 'POST /api/ops/transfer/chunk?profile=default'])
})

test('a hosted agent locked read-only receives nothing, also when it is locked during the copy or before Undo', async () => {
  const g = gateways()
  const locked = new BotTransfer(g.here, timing)
  await locked.start(address, unlessLocked(g.there, () => true), ivy)
  const job = await finish(locked)
  assert.equal(job.phase, 'failed')
  assert.match(job.error!, /read-only access/)
  assert.ok(!g.calls.some((c) => c.side === 'there' && c.body))
  assert.equal(g.discards().length, 1)
  let lock = false
  const open = gateways((side, q) => {
    if (side === 'there' && q.path.endsWith('/transfer/chunk') && body(q).offset > 0) lock = true
    return instead
  })
  const late = new BotTransfer(open.here, timing)
  await late.start(address, unlessLocked(open.there, () => lock), ivy)
  assert.equal((await finish(late)).phase, 'failed')
  assert.ok(!open.calls.some((c) => c.side === 'there' && c.path.endsWith('/profiles') && c.body))
  let after = false
  const done = gateways()
  const undo = new BotTransfer(done.here, timing)
  await undo.start(address, unlessLocked(done.there, () => after), ivy)
  await finish(undo)
  after = true
  await undo.undo()
  assert.deepEqual([undo.job!.undo, undo.job!.created], ['ready', ['ivy']])
  assert.ok(!done.calls.some((c) => c.path.endsWith('/undo')))
})

test('Undo stays available while the hosted agent still holds a copied bot', async () => {
  let ok = false
  const lost = gateways((_, q) => {
    if (q.path.endsWith('/status') && q.query) throw new GatewayHttpError(0)
    if (q.path.endsWith('/undo'))
      return ok ? { ok: true, removed: ['ivy'], failed: [] } : { ok: false, removed: [], failed: [{ name: 'ivy', error: 'Busy' }] }
    return instead
  })
  const copy = new BotTransfer(lost.here, timing)
  await copy.start(address, lost.there, ivy)
  await finish(copy)
  await copy.undo()
  assert.deepEqual([copy.job!.undo, copy.job!.failed], ['ready', [{ name: 'ivy', error: 'Busy' }]])
  assert.match(copy.job!.error!, /could not be removed/)
  ok = true
  await copy.undo()
  assert.deepEqual([copy.job!.undo, copy.job!.error], ['done', undefined])
})

test('an archive that could not be deleted is remembered and deleted at the next connection', async () => {
  const root = mkdtempSync(join(tmpdir(), 'hq-copy-'))
  try {
    const saved = () => archiveList(join(root, 'gateway', 'bot-copy-cleanup.json'))
    let offline = true
    const g = gateways((_, q) => {
      if (q.path.endsWith('/discard') && offline) throw new GatewayHttpError(0)
      return instead
    })
    const copy = new BotTransfer(g.here, timing, saved())
    await copy.start(address, g.there, ivy)
    await finish(copy)
    assert.deepEqual(saved().read(), [archive])
    const next = new BotTransfer(g.here, timing, saved())
    await next.sweep(0)
    assert.deepEqual(saved().read(), [archive])
    offline = false
    await next.sweep(1000)
    assert.deepEqual(saved().read(), [archive])
    await next.sweep(60000)
    assert.deepEqual(saved().read(), [])
    const quiet = g.calls.length
    await next.sweep(200000)
    assert.equal(g.calls.length, quiet)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('closing during a copy deletes the archive without waiting for the request in flight', async () => {
  let paths: string[] = []
  const list: ArchiveList = { read: () => paths, save: (next) => { paths = next } }
  let sending = () => {}
  const started = new Promise<void>((resolve) => { sending = resolve })
  const g = gateways((side, q) => {
    if (side !== 'there' || !q.path.endsWith('/transfer/chunk')) return instead
    assert.deepEqual(paths, [archive])
    sending()
    return new Promise(() => {})
  })
  const copy = new BotTransfer(g.here, timing, list)
  await copy.start(address, g.there, ivy)
  await started
  await copy.close()
  assert.deepEqual([copy.job!.phase, g.discards().length, paths], ['cancelled', 1, []])
})
