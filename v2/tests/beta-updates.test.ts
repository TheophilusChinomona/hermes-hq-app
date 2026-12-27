import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { AutoUpdater, Dialog, MessageBoxOptions } from 'electron'
import { betaUpdates, macChannel } from '../electron/betaUpdates'

function fixture() {
  let menu = { label: '', enabled: true }
  const calls: string[] = []
  const phases: (string | undefined)[] = []
  const prompts: MessageBoxOptions[] = []
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: ({ url }: { url: string }) => calls.push(url),
    checkForUpdates: () => calls.push('check'),
    quitAndInstall: () => calls.push('install'),
  })
  const dialog = {
    async showMessageBox(box: MessageBoxOptions) {
      prompts.push(box)
      return { response: prompts.length === 1 ? 1 : 0 }
    },
  }
  const updates = betaUpdates(
    updater as unknown as AutoUpdater,
    macChannel(updater),
    dialog as unknown as Dialog,
    '2.0.5',
    () => menu,
    (phase) => phases.push(phase),
    async () =>
      new Response(
        JSON.stringify({
          name: '2.0.6',
          url: `https://gethqapp.com/beta/HQ-2-Preview-2.0.6-${process.arch}.zip`,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  )
  function rebuild() {
    const next = updates.menuItem()
    menu = next
    return next
  }
  return { menu: rebuild(), calls, prompts, updater, check: updates.check, rebuild, updates, phases }
}

test('Mac updates only hand the running architecture’s feed and ZIP to Squirrel', async () => {
  for (const arch of ['x64', 'arm64'] as const) {
    const calls: string[] = []
    const updater = Object.assign(new EventEmitter(), {
      setFeedURL: ({ url }: { url: string }) => calls.push(url),
      checkForUpdates: () => calls.push('check'),
      quitAndInstall() {},
    })
    const feed = `https://gethqapp.com/beta/mac/${arch}/2.0.5`
    let offered = arch === 'x64' ? 'arm64' : 'x64'
    const updates = betaUpdates(updater as unknown as AutoUpdater, macChannel(updater, arch), {} as Dialog, '2.0.5', () => null,
      undefined, async (url) => {
        calls.push(String(url))
        return Response.json({ name: '2.0.6', url: `https://gethqapp.com/beta/HQ-2-Preview-2.0.6-${offered}.zip` })
      })
    await updates.check(false)
    assert.deepEqual(calls, [feed])
    offered = arch
    await updates.check(false)
    assert.deepEqual(calls, [feed, feed, feed, 'check'])
    assert.throws(() => macChannel(updater, 'ia32'), /Unsupported/)
  }
})

test('More reflects a download, clears failures and can reopen only the ready restart prompt', async () => {
  const { calls, prompts, updater, updates, phases } = fixture()
  await updates.review()
  assert.deepEqual(calls, [])
  await updates.check(false)
  assert.equal(updates.phase, undefined)
  updater.emit('update-available')
  await updates.review()
  assert.equal(prompts.length, 0)
  updater.emit('error', new Error())
  assert.equal(updates.phase, undefined)
  await updates.check(false)
  updater.emit('update-available')
  updater.emit('update-downloaded', {}, '', '2.0.6')
  await updates.review() // The first prompt is still visible.
  assert.equal(prompts.length, 1)
  assert.equal(updates.phase, 'ready')
  assert.deepEqual(phases, ['downloading', undefined, 'downloading', 'ready'])
  assert.equal(calls.at(-1), 'check')
  await updates.review()
  assert.equal(prompts.length, 2)
  assert.equal(calls.at(-1), 'install')
})

test('rebuilding the Mac menu preserves progress, retry and the pending restart after Later', async () => {
  const { menu, calls, prompts, updater, check, rebuild } = fixture()
  assert.equal(menu.id, 'beta-updates')
  await check(false)
  const checking = rebuild()
  assert.equal(checking.label, 'Checking for Updates…')
  assert.equal(checking.enabled, false)
  updater.emit('error', new Error())
  const retry = rebuild()
  assert.equal(retry.label, 'Check for Updates…')
  assert.equal(retry.enabled, true)
  retry.click()
  await new Promise((r) => setTimeout(r, 10))
  updater.emit('update-available')
  const downloading = rebuild()
  assert.equal(downloading.label, 'Downloading Update…')
  assert.equal(downloading.enabled, false)
  downloading.click()
  assert.deepEqual(calls.slice(1), ['check', 'check'])

  // The fixture chooses Later for the first dialog, then confirms the next one.
  assert.equal(prompts.length, 0)
  updater.emit('update-downloaded', {}, '', '2.0.6')
  await Promise.resolve()
  const restart = rebuild()
  assert.equal(restart.label, 'Restart to Update…')
  assert.equal(restart.enabled, true)
  assert.equal(prompts.length, 1)
  restart.click()
  await Promise.resolve()
  assert.equal(prompts.length, 2)
  assert.deepEqual(calls.slice(1), ['check', 'check', 'install'])
})

test('beta checks coalesce and a background failure stays quiet', async () => {
  const { check, updater, menu, calls, prompts } = fixture()
  const pending = check(false)
  await check()
  await pending
  assert.equal(menu.enabled, false)
  assert.deepEqual(calls, [`https://gethqapp.com/beta/mac/${process.arch}/2.0.5`, 'check'])
  updater.emit('error', new Error())
  assert.equal(menu.enabled, true)
  await check(false)
  updater.emit('update-not-available')
  assert.equal(prompts.length, 0)
  await check()
  updater.emit('update-not-available')
  assert.match(prompts[0].detail!, /2\.0\.5/)
  await check()
  updater.emit('error', new Error())
  assert.equal(prompts[1].type, 'warning')
  assert.equal(menu.enabled, true)
})

test('a downloaded update waits for restart, including after choosing Later', async () => {
  const { check, updater, menu, calls, prompts } = fixture()
  await check(false)
  updater.emit('update-available')
  assert.equal(menu.enabled, false)
  updater.emit('update-downloaded', {}, '', '2.0.6')
  await Promise.resolve()
  assert.equal(menu.label, 'Restart to Update…')
  assert.equal(prompts[0].cancelId, 1)
  assert.match(prompts[0].message, /2\.0\.6/)
  await check(false)
  assert.equal(prompts.length, 1)
  assert.equal(calls.at(-1), 'check')
  await check()
  await Promise.resolve()
  assert.deepEqual(calls.slice(1), ['check', 'install'])
})

test('every failure leaves its cause for the log, including a silent background one', async () => {
  const cases = [
    [async () => new Response('', { status: 503 }), /HTTP 503/],
    [async () => { throw new TypeError('fictional network failure') }, /fictional network failure/],
  ] as const
  for (const [load, message] of cases) {
    const records: { phase: string; error: { message: string | null } }[] = []
    const updater = Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates() {} })
    const updates = betaUpdates(updater as unknown as AutoUpdater, macChannel(updater), {} as Dialog, '2.0.5', () => null,
      undefined, load as typeof fetch, record => records.push(record))
    await updates.check(false)
    assert.equal(records.length, 1)
    assert.match(records[0].error.message!, message)
  }
  const records: { phase: string; error: { domain: string | null; code: unknown } }[] = []
  const updater = Object.assign(new EventEmitter(), { setFeedURL() {}, checkForUpdates() {} })
  const updates = betaUpdates(updater as unknown as AutoUpdater, macChannel(updater), {} as Dialog, '2.0.5', () => null, undefined,
    (async () => new Response(JSON.stringify({ name: '2.0.6',
      url: `https://gethqapp.com/beta/HQ-2-Preview-2.0.6-${process.arch}.zip` }))) as typeof fetch,
    record => records.push(record))
  await updates.check(false)
  updater.emit('update-available')
  updater.emit('error', Object.assign(new Error('fictional'), { domain: 'NSURLErrorDomain', code: -1005 }), 'fictional')
  assert.deepEqual(records.map(r => [r.phase, r.error.domain, r.error.code]), [['downloading', 'NSURLErrorDomain', -1005]])
})
