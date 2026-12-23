import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserGesture } from '../electron/claw/liveBrowser'
import { browserAddress, browserFrame, imageSize } from '../electron/claw/browserImages'
import { createViewerFilter, viewerPacket } from '../electron/claw/liveDesktop'
import { observerUrl, streamUrl } from '../electron/claw/liveSocket'
import type { LiveData } from '../src/shared/clawLive'
import { workbench } from './support/claw-tools'

const gateway = () => 'wss://sample.example/gateway/'
const path = '/desktop/observe?token=one-use'
const sample = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
test('Screen tickets never pass through renderer URLs, other hosts, ports or weaker schemes', () => {
  for (const bad of [
    '//elsewhere.example/socket',
    'wss://other.example/socket',
    'wss://sample.example:12345',
    'http://sample.example/socket',
    'ws://sample.example/socket',
    '\\\\other.example\\view',
    'wss://user:pass@sample.example',
    'https:evil',
    'javascript:alert(0)',
    'a b',
    'a\nb',
    '#',
  ])
    assert.equal(streamUrl(gateway(), bad), undefined, bad)
  assert.equal(
    streamUrl(gateway(), '/browser/screencast?token=ok')?.href,
    gateway() + 'browser/screencast?token=ok',
  )
  assert.equal(streamUrl(gateway(), 'https://sample.example/socket')?.href, 'wss://sample.example/socket')
  assert.equal(observerUrl(gateway(), path)?.href, gateway() + path.slice(1))
  for (const other of [
    '/desktop/observe?token=',
    '/desktop/observe?key=a',
    path + '&token=dup',
    path + '&extra=true',
    path + '#other',
    '/desktop/../desktop/observe?token=ok',
    'wss://sample.example' + path,
  ])
    assert.equal(observerUrl(gateway(), other), undefined, other)
})
test('Screencast parser reads bounded CSS dimensions and scrubs addresses. Gestures are fixed and bounded.', () => {
  const meta = Buffer.from(
    JSON.stringify({ cssWidth: 960, cssHeight: 625, url: 'https://example.org/proof?name=person#fragment' }),
  )
  const frame = Buffer.concat([Buffer.alloc(4), meta, sample])
  frame.writeUInt32BE(meta.length)
  const parsed = browserFrame(frame)!
  assert.equal(parsed.width, 960)
  assert.equal(parsed.height, 625)
  assert.equal(parsed.url, 'https://example.org/proof')
  assert.equal(browserFrame(frame.subarray(0, 8)), undefined)
  frame.writeUInt32BE(0xffff)
  assert.equal(browserFrame(frame), undefined)
  const huge = Buffer.from(sample)
  huge.writeUInt32BE(0xffffffff, 16)
  assert.equal(imageSize(huge), undefined)
  assert.equal(imageSize(Buffer.from('<svg/>')), undefined)
  assert.equal(imageSize(Buffer.from([255, 216, 255, 216])), undefined)
  for (const url of [
    'https://me:pass@site.example',
    'file:///path',
    'javascript:alert(1)',
    'data:text/html,<h1>Test</h1>',
  ])
    assert.throws(() => browserAddress(url))
  assert.deepEqual(browserGesture({ action: 'click', x: 0.5, y: 1 }, parsed), {
    kind: 'clickCoords',
    x: 480,
    y: 624,
  })
  assert.throws(() => browserGesture({ action: 'wheel', x: Number.NaN, y: 1 }, parsed))
  assert.throws(() => browserGesture({ action: 'click', x: 2, y: 1 }, parsed))
  assert.throws(() => browserGesture({ action: 'press', value: 'not+an+allowed+key' }, parsed))
  assert.throws(() => browserGesture({ action: 'keys', value: 'alert(1)' }, parsed))
})
test('Watching cannot send input. Control requires a decoded frame and a fresh tab plus device approval.', async () => {
  const packets: LiveData[] = []
  const tab = { targetId: 'A', url: 'https://sample.example/page?secret=hidden' }
  const a = workbench(
    {
      'browser.request': (q) => {
        if (q.path === '/') return { running: true }
        if (q.path === '/tabs') return { tabs: [tab] }
        if (q.path === '/screencast') return { wsPath: 'wss://example.org/other' }
        if (q.path === '/screenshot') return { data: sample.toString('base64') }
        return { ok: true }
      },
    },
    { gateway, live: ({ data }) => packets.push(data) },
  )
  const home = async () => a.visit(await a.open('liveWorkspace'), 'Browser')
  const stale = await home()
  tab.url += '2'
  assert.ok(!JSON.stringify(stale).includes('hidden'))
  await assert.rejects(a.apply(stale, 'Control tab'), /changed/)
  const view = await a.apply(await home(), 'Watch tab')
  await a.stream(view, { action: 'start' })
  assert.ok(packets.find((d) => d.kind === 'frame' && d.fallback))
  await a.stream(view, { action: 'ack', bytes: sample.length })
  await assert.rejects(a.stream(view, { action: 'reload' }), /view only/)
  const page = await a.apply(await home(), 'Control tab')
  await assert.rejects(a.stream(page, { action: 'reload' }), /Wait/)
  await a.stream(page, { action: 'start' })
  await assert.rejects(a.stream(page, { action: 'reload' }), /Wait/)
  await a.stream(page, { action: 'ack', bytes: sample.length })
  await a.stream(page, { action: 'type', value: 'words' })
  assert.deepEqual(a.sent('browser.request').at(-1), {
    method: 'POST',
    path: '/act',
    body: { targetId: 'A', kind: 'insertText', text: 'words' },
  })
  await assert.rejects(a.stream(page, { action: 'navigate', value: 'javascript:alert(1)' }))
  a.state.writable = false
  await assert.rejects(a.stream(page, { action: 'reload' }))
  assert.equal(a.state.approvals, 3)
  a.service.clear()
})
test('Desktop viewing accepts only protocol negotiation, repaint, and extended clipboard caps packets', () => {
  const filter = createViewerFilter()
  assert.ok(filter.accept(Buffer.from('RFB 003.008\n')))
  assert.ok(filter.accept(Buffer.from([1])))
  assert.ok(filter.accept(Buffer.from([1])))
  for (const bytes of [
    [3, ...Array(9).fill(0)],
    [2, 0, 0, 1, 0, 0, 0, 1],
    [6, 0, 0, 0, 0xff, 0xff, 0xff, 0xf8, 0x01, 0, 0, 0x01, 0, 0, 0, 0],
  ]) {
    assert.ok(filter.accept(Buffer.from(bytes)))
    assert.ok(viewerPacket(Buffer.from(bytes)))
  }
  for (const bytes of [
    [1],
    Buffer.from('RFB 003.008\n'),
    [4],
    [5],
    [6],
    [6, 0, 0, 0, 0, 0, 0, 2, 65, 66],
    [6, 0, 0, 0, 0xff, 0xff, 0xff, 0xf8, 0x10, 0, 0, 0x01, 0, 0, 0, 0],
    [6, 0, 0, 0, 0xff, 0xff, 0xff, 0xf8, 0x1f, 0, 0, 0x01, 0, 0, 0, 0],
    [250],
    [255],
    [2, 0, 0, 1, 0, 0, 0, 0, 5],
    [3, 0, 0, 0],
    [0, 1, 0],
    [1, 1, 5],
    [1, 4],
  ]) {
    assert.equal(filter.accept(Buffer.from(bytes)), false)
    assert.equal(viewerPacket(Buffer.from(bytes)), false)
  }
})
function display() {
  const a = workbench(
    {
      'desktop.observe': () => ({ wsPath: path, transport: 'rfb', control: false }),
      'desktop.release': () => ({ ok: true }),
      'desktop.launch': () => ({ ok: true }),
      'node.list': () => ({ nodes: [{ nodeId: 'studio' }] }),
      'environments.list': () => ({
        environments: [
          { id: 'dev', type: 'worker' },
          { id: 'not-worker', type: 'other' },
        ],
      }),
    },
    { gateway },
  )
  const open = async () => a.visit(await a.open('liveWorkspace'), 'Desktop')
  return { a, open }
}
test('Only a reviewed desktop target receives credentials. Control can be downgraded, tickets release once.', async () => {
  const { a, open } = display()
  const page = await open()
  assert.equal(a.actions(page).filter((action) => action.label === 'Connect to desktop').length, 3)
  const review = await a.review(
    page,
    'Connect to desktop',
    { control: 'true', username: ' jane ', password: ' example password ' },
    1,
  )
  assert.ok(review.sensitive && !JSON.stringify(review).includes('example password'))
  assert.equal(a.sent('desktop.observe').length, 0)
  const screen = (await a.confirm(page, review.token)).panel!
  assert.ok(!JSON.stringify(screen).includes('one-use'))
  assert.deepEqual(a.sent('desktop.observe'), [
    {
      control: true,
      source: { kind: 'node', nodeId: 'studio' },
      credentials: { username: 'jane', password: ' example password ' },
    },
  ])
  assert.ok(screen.live?.kind === 'desktop' && !screen.live.control)
  await assert.rejects(
    a.stream(screen, { action: 'screen', bytes: new Uint8Array([4, 1, 0, 0, 0, 0, 0, 0]).buffer }),
    /view only/,
  )
  await a.stream(screen, { action: 'disconnect' })
  await a.service.run({ profile: a.profile, action: 'back', page: screen.id })
  assert.deepEqual(a.sent('desktop.release'), [{ wsPath: path }])
  const worker = await open()
  await assert.rejects(a.review(worker, 'Connect to desktop', { password: 'never' }, 2))
  const next = await a.apply(worker, 'Launch terminal')
  await a.apply(next, 'Connect to desktop', {}, 2)
  const source = { kind: 'environment', environmentId: 'dev' }
  assert.deepEqual(a.sent('desktop.observe').at(-1), { source, control: false })
  assert.deepEqual(a.sent('desktop.launch'), [{ source, app: 'terminal' }])
  a.service.clear()
  assert.equal(a.sent('desktop.release').length, 2)
})
test('A desktop ticket arriving after cancellation or with an invalid transport is still released', async () => {
  const { a, open } = display()
  const page = await open()
  a.methods['desktop.observe'] = () => ({ wsPath: path, transport: 'other' })
  await assert.rejects(a.apply(page, 'Connect to desktop'), /Unsupported/)
  a.methods['desktop.observe'] = () => {
    a.service.clear()
    return { wsPath: path, transport: 'rfb' }
  }
  await assert.rejects(a.apply(page, 'Connect to desktop'), /changed/)
  assert.deepEqual(a.sent('desktop.release'), [{ wsPath: path }, { wsPath: path }])
})
