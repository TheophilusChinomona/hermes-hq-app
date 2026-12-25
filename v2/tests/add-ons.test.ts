import { here } from './support/platform'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AddOns } from '../electron/addOns'
import {
  addOnHeadline,
  addOnLine,
  addOnNeeded,
  addOnTitle,
  addOnWhy,
  botNames,
  installByHandPrompt,
  installPrompt,
  restartPrompt,
  versionAtLeast,
  wantedBrowser,
  wantedPush,
  type AddOnEvent,
} from '../src/shared/addOns'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { allowsRead } from '../src/shared/readOnly'

const say = (key: string) => key
type Copy = { name: string; version: string; status?: string }
/** A fictional gateway: what each Bot has on disk, and what the running server loaded at its last start. */
function studio(
  t: { after(fn: () => void): void },
  change: {
    cloud?: boolean
    published?: string
    refuses?: string[]
    writable?: boolean
    releases?: () => Promise<unknown>
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-add-ons-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const disk: Record<string, Copy[]> = { default: [], otto: [], ivy: [] }
  const loaded = { push: '', browser: '' }
  const calls: [string, string, string?][] = []
  const events: AddOnEvent[] = []
  let now = 1_800_000_000_000
  let online = true
  let steps: (() => void)[] = []
  const make = () => {
    const addOns = new AddOns({
      cloud: !!change.cloud,
      file: join(dir, 'add-ons.json'),
      writable: () => change.writable !== false,
      online: () => online,
      now: () => now,
      bots: () => [
        { id: 'default', name: 'Hermes' },
        { id: 'otto', name: 'Otto' },
        { id: 'ivy', name: 'Ivy' },
      ],
      http: async ({ path }) => {
        if (path === '/api/plugins/hermes-hq-push/status' && loaded.push)
          return { pluginVersion: loaded.push }
        if (path === '/api/plugins/hermes-hq-browser/health' && loaded.browser)
          return { protocol: 3, version: loaded.browser, installed: true, drift: [] }
        throw new GatewayHttpError(404)
      },
      plugins: async (profile, q) => {
        const id = String(q.identifier ?? q.name ?? '')
        calls.push([profile, String(q.action), id || undefined])
        if (q.action === 'list')
          return { plugins: disk[profile].map((row) => ({ status: 'enabled', ...row })) } as never
        if (change.refuses?.includes(profile)) return { ok: false }
        const name = id.split('/').at(-1)!
        disk[profile] = disk[profile].filter((row) => row.name !== name)
        if (q.action === 'install')
          disk[profile].push({
            name,
            version: name.endsWith('browser') ? wantedBrowser : (change.published ?? wantedPush),
          })
        return { ok: true }
      },
      releases: change.releases,
      emit: (event) => {
        events.push(event)
        if (event.ask) for (const step of steps.splice(0)) step()
      },
      wait: async (ms) => {
        now += ms
        await new Promise(setImmediate)
      },
    })
    return addOns
  }
  const restart = () => {
    const find = (name: string) => disk.default.find((row) => row.name === name)?.version ?? ''
    loaded.push = find('hermes-hq-push')
    loaded.browser = find('hermes-hq-browser')
  }
  const until = async (addOns: AddOns, done: () => boolean) => {
    for (let i = 0; i < 20000 && !done(); i++) await new Promise(setImmediate)
    assert.ok(done(), JSON.stringify(addOns.state().run))
  }
  return {
    disk,
    loaded,
    calls,
    events,
    make,
    restart,
    until,
    onAsk: (fn: () => void) => steps.push(fn),
    connection: (value: boolean) => {
      online = value
    },
    later: (ms: number) => {
      now += ms
    },
  }
}

test('one click sets up every Bot and the browser add-on, asks for one restart, and says when it is on', async (t) => {
  const gateway = studio(t)
  const addOns = gateway.make()
  await addOns.request({ action: 'launch' })
  assert.equal(gateway.events.at(-1)?.offer, true)
  let run = addOns.state().run!
  assert.deepEqual(
    [run.phase, run.setUp, run.addOns, run.steps[1].note],
    ['asking', true, 'both', { key: 'For all %@ Bots', values: ['3'] }],
  )
  assert.equal(addOnHeadline(run, say), 'Set Up the Add-ons?')
  assert.ok(addOnNeeded(addOns.state()))
  assert.equal(
    gateway.calls.some(([, action]) => action === 'install'),
    false,
    'nothing changes before the click',
  )
  gateway.onAsk(() => {
    const ask = gateway.events.at(-1)!.ask!
    assert.equal(ask.profile, 'default')
    assert.match(ask.text, /restarts, the browser plugin adds itself/)
    void addOns.request({ action: 'asked', id: 'another', ok: false })
    void addOns.request({ action: 'asked', id: ask.id, ok: true }).then(gateway.restart)
  })
  await addOns.request({ action: 'install' })
  await gateway.until(addOns, () => addOns.state().run?.phase === 'ended')
  run = addOns.state().run!
  assert.deepEqual(run.end, { kind: 'on', version: wantedPush })
  assert.deepEqual(
    run.steps.map((step) => step.state),
    ['done', 'done', 'done', 'done'],
  )
  assert.equal(addOnHeadline(run, say), 'Both Add-ons Are On')
  assert.deepEqual(
    gateway.calls.filter(([, action]) => action === 'install').map(([profile, , id]) => [profile, id]),
    [
      ['default', 'mrcharlesiv/hermes-hq-plugins/hermes-hq-push'],
      ['otto', 'mrcharlesiv/hermes-hq-plugins/hermes-hq-push'],
      ['ivy', 'mrcharlesiv/hermes-hq-plugins/hermes-hq-push'],
      ['default', 'mrcharlesiv/hermes-hq-plugins/hermes-hq-browser'],
    ],
  )
  assert.equal(addOns.state().need, undefined)
  await addOns.request({ action: 'dismiss' })
  assert.equal(addOns.state().run, undefined)
})

test('the offer comes once, and Not Now leaves a quiet reminder that survives a relaunch', async (t) => {
  const gateway = studio(t)
  const first = gateway.make()
  await first.request({ action: 'launch' })
  await first.request({ action: 'dismiss' })
  first.close()
  const again = gateway.make()
  assert.equal(addOnTitle(again.state(), say), 'Add-on Needed')
  await again.request({ action: 'launch' })
  assert.equal(again.state().run, undefined)
  assert.equal(gateway.events.filter((event) => event.offer).length, 1)
  assert.ok(addOnNeeded(again.state()))
  await again.request({ action: 'check' })
  assert.equal(again.state().run?.phase, 'asking')
})

test('only the Bots without their own copy are updated, and that restart is seen as a dropped connection', async (t) => {
  const gateway = studio(t)
  gateway.disk.default.push({ name: 'hermes-hq-push', version: wantedPush })
  gateway.disk.otto.push(
    { name: 'hermes-hq-push', version: '0.9.12' },
    { name: 'dispatch-push', version: '0.1.0' },
  )
  gateway.disk.ivy.push({ name: 'hermes-hq-push', version: wantedPush })
  gateway.restart()
  const addOns = gateway.make()
  await addOns.request({ action: 'check' })
  assert.equal(
    addOnWhy(addOns.state().run!.need!, say),
    'Otto doesn’t have the add-on yet, so its alerts and questions can’t reach you.',
  )
  await addOns.request({ action: 'byHand', on: true })
  assert.equal(addOns.state().run!.steps[2].note?.key, 'You do it on Hermes’s computer. HQ waits for it.')
  await addOns.request({ action: 'install' })
  await gateway.until(addOns, () => addOns.state().run?.end?.kind === 'yours')
  assert.deepEqual(
    gateway.calls.filter(([, action]) => action === 'install').map(([profile]) => profile),
    ['otto'],
  )
  assert.ok(
    gateway.calls.some(
      ([profile, action, name]) => profile === 'otto' && action === 'remove' && name === 'dispatch-push',
    ),
  )
  assert.equal(
    gateway.events.some((event) => event.ask),
    false,
    'no chat opens',
  )
  await addOns.request({ action: 'dismiss' })
  assert.ok(addOns.state().run?.watching, 'closing the sheet keeps watching')
  gateway.connection(false)
  await new Promise(setImmediate)
  await gateway.until(addOns, () => addOns.state().run?.end?.kind === 'on')
  assert.equal(gateway.make().state().byHand, true)
})

test('an add-on that isn’t published yet asks for no restart, and the reminder waits a day', async (t) => {
  const gateway = studio(t, { published: '0.9.80', cloud: true })
  const addOns = gateway.make()
  await addOns.request({ action: 'check' })
  assert.deepEqual([addOns.state().run!.addOns, addOns.state().canChoose], ['push', false])
  await assert.rejects(addOns.request({ action: 'byHand', on: true }), /who restarts/)
  await addOns.request({ action: 'install' })
  await gateway.until(addOns, () => addOns.state().run?.phase === 'ended')
  assert.deepEqual(addOns.state().run!.end, {
    kind: 'notOut',
    have: '0.9.80',
    want: wantedPush,
    browser: false,
  })
  assert.match(addOnLine(addOns.state().run!, say)!, /0\.9\.94.*0\.9\.80/)
  assert.equal(
    gateway.events.some((event) => event.ask),
    false,
  )
  assert.equal(addOnNeeded(addOns.state()), false)
  assert.equal(addOnTitle(addOns.state(), say), 'Add-on 0.9.94 Not Out Yet')
  gateway.later(25 * 3600_000)
  assert.ok(addOnNeeded(addOns.state()))
})

test('a refused install goes to the main Bot, and a request that never arrives is said', async (t) => {
  const gateway = studio(t, { refuses: ['default'], cloud: true })
  const addOns = gateway.make()
  await addOns.request({ action: 'check' })
  gateway.onAsk(() => {
    const ask = gateway.events.at(-1)!.ask!
    assert.equal(ask.text, here(installPrompt))
    void addOns.request({
      action: 'asked',
      id: ask.id,
      ok: false,
      reason: 'Finish recording, then try again.',
    })
  })
  await addOns.request({ action: 'install' })
  await gateway.until(addOns, () => addOns.state().run?.phase === 'ended')
  const { end } = addOns.state().run!
  assert.ok(
    end?.kind === 'failed' &&
      end.title.key === 'Couldn’t Ask %@' &&
      end.reason.key.startsWith('Finish recording'),
  )
})

test('a main Bot that installs it leaves the restart to someone who does that themselves', async (t) => {
  const gateway = studio(t, { refuses: ['default'] })
  const addOns = gateway.make()
  await addOns.request({ action: 'check' })
  await addOns.request({ action: 'byHand', on: true })
  let text = ''
  gateway.onAsk(() => {
    const ask = gateway.events.at(-1)!.ask!
    text = ask.text
    void addOns.request({ action: 'asked', id: ask.id, ok: false })
  })
  await addOns.request({ action: 'install' })
  await gateway.until(addOns, () => addOns.state().run?.phase === 'ended')
  assert.equal(text, here(installByHandPrompt))
  assert.match(installPrompt, /needs one restart/)
  assert.match(installByHandPrompt, /Don’t restart anything\./)
  assert.doesNotMatch(installByHandPrompt, /nohup|sleep 15/)
  for (const prompt of [installPrompt, installByHandPrompt])
    assert.match(prompt, /hermes plugins install mrcharlesiv\/hermes-hq-plugins\/hermes-hq-push --enable/)
})

test('no answer changes nothing, read-only gateways are refused, and versions compare as numbers', async (t) => {
  const locked = studio(t, { writable: false })
  const addOns = locked.make()
  await addOns.request({ action: 'launch' })
  assert.equal(locked.calls.length, 0)
  await assert.rejects(addOns.request({ action: 'check' }), /Read-only/)
  assert.ok(allowsRead('addOns', { action: 'state' }))
  assert.equal(allowsRead('addOns', { action: 'install' }), false)
  assert.ok(
    versionAtLeast('0.9.12', '0.9.9') &&
      versionAtLeast('1', '0.9') &&
      !versionAtLeast('', '0') &&
      !versionAtLeast('1.x', '0'),
  )
  assert.equal(botNames(['Otto', 'Ivy', 'Wren', 'Juno']), 'Otto, Ivy and 2 more')
  assert.match(
    restartPrompt({ push: false, browserUpdate: true }),
    new RegExp('updated it to version ' + wantedBrowser.replaceAll('.', '\\.')),
  )
  assert.match(restartPrompt({ push: true }), /Run it once only/)
})

test('a click while the launch check is still reading gets its own answer', async (t) => {
  const gateway = studio(t)
  const addOns = gateway.make()
  await addOns.request({ action: 'launch' })
  await addOns.request({ action: 'dismiss' })
  const launch = addOns.request({ action: 'launch' })
  const asked = addOns.request({ action: 'check' })
  assert.equal(addOns.state().run?.phase, 'checking')
  await Promise.all([launch, asked])
  assert.equal(addOns.state().run?.phase, 'asking')
  // The same with nothing to do.
  for (const rows of Object.values(gateway.disk)) rows.push({ name: 'hermes-hq-push', version: wantedPush })
  gateway.restart()
  await addOns.request({ action: 'dismiss' })
  await Promise.all([addOns.request({ action: 'launch' }), addOns.request({ action: 'check' })])
  assert.deepEqual(addOns.state().run?.end, { kind: 'upToDate' })
})

test('the offer says what an update brings for the Bot furthest behind, and survives GitHub being away', async (t) => {
  let answer!: (rows: unknown) => void
  let fail = false
  const gateway = studio(t, {
    releases: async () => {
      if (fail) throw Error('rate limited')
      return new Promise((resolve) => {
        answer = resolve
      })
    },
  })
  gateway.loaded.push = wantedPush
  gateway.disk.default = [{ name: 'hermes-hq-push', version: wantedPush }]
  gateway.disk.otto = [{ name: 'hermes-hq-push', version: '0.9.85' }]
  gateway.disk.ivy = [{ name: 'hermes-hq-push', version: '0.9.91' }]
  const addOns = gateway.make()
  await addOns.request({ action: 'check' })
  let changes = addOns.state().run!.changes!
  assert.deepEqual(
    changes.map((row) => [row.plugin, row.from, row.to, row.loading, row.bots]),
    [['hermes-hq-push', '0.9.85', wantedPush, true, ['Otto', 'Ivy']]],
  )
  assert.equal(changes[0].lines.at(-1)?.version, '0.9.86')
  answer([{ commit: { message: 'hermes-hq-push 0.9.99: adds quiet hours' } }])
  await gateway.until(addOns, () => !addOns.state().run!.changes![0].loading)
  changes = addOns.state().run!.changes!
  assert.deepEqual(
    [changes[0].to, changes[0].lines[0]],
    ['0.9.99', { version: '0.9.99', line: 'Adds quiet hours' }],
  )
  // A Bot without any copy makes this a new install for it.
  fail = true
  gateway.disk.ivy = []
  await addOns.request({ action: 'dismiss' })
  await addOns.request({ action: 'check' })
  await gateway.until(addOns, () => !addOns.state().run!.changes![0].loading)
  changes = addOns.state().run!.changes!
  assert.deepEqual(
    [changes[0].from, changes[0].to, changes[0].lines[0].version],
    [undefined, wantedPush, wantedPush],
  )
})
