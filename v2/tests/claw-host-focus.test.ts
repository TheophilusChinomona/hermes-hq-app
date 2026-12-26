import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { createRequire } from 'node:module'
import { workbench } from './support/claw-tools'

test('OpenClaw approval waits for focus after the system prompt and pairing creates no code before focus returns', async (t) => {
  const previousPlatform = process.platform
  t.after(() => Object.defineProperty(process, 'platform', { value: previousPlatform, configurable: true }))
  const approvals: string[] = []
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
  const loader = Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown
  }
  const original = loader._load
  let hostModule: typeof import('../electron/claw/host')
  loader._load = (request, parent, isMain) => {
    if (request === 'electron') {
      return {
        clipboard: { writeText: async () => {}, readText: async () => '' },
        dialog: {},
        nativeImage: {},
        shell: {},
        BrowserWindow: class {},
        session: {},
      }
    }
    if (
      request === '../deviceApproval' &&
      typeof parent === 'object' &&
      parent &&
      'filename' in parent &&
      String(parent.filename).endsWith('/claw/host.ts')
    ) {
      return {
        approveDevice: async (scope: string) => {
          approvals.push(scope)
          await new Promise((resolve) => setTimeout(resolve, 20))
        },
        clawApprovalScope: (scope?: 'reveal' | 'pairing') =>
          scope === 'reveal' ? 'gatewayReveal' : scope === 'pairing' ? 'gatewayPairing' : 'gatewayEdit',
      }
    }
    return original(request, parent, isMain)
  }
  try {
    const req = createRequire(import.meta.url)
    hostModule = req('../electron/claw/host')
  } finally {
    loader._load = original
  }
  let focused = false
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => focused,
  } as unknown as import('electron').BrowserWindow
  const host = hostModule.clawHost(
    () => win,
    () => ({ base: 'https://gateway.test', device: {} as import('../electron/openClawTransport').OpenClawCredentials }),
  )

  approvals.length = 0
  focused = false
  const begin = Date.now()
  const pending = host.approve('reveal')
  setTimeout(() => {
    focused = true
  }, 100)
  await pending
  assert.deepEqual(approvals, ['gatewayReveal'])
  assert.ok(Date.now() - begin >= 80)

  approvals.length = 0
  focused = false
  const neverBegin = Date.now()
  await assert.rejects(host.approve('pairing'), /Return to this gateway window to continue/)
  assert.ok(Date.now() - neverBegin >= 540)
  assert.deepEqual(approvals, ['gatewayPairing'])

  focused = false
  approvals.length = 0
  const events: string[] = []
  const wb = workbench(
    {
      'device.pair.setupCode': () => {
        events.push('gateway')
        assert.equal(focused, true)
        return {
          setupId: 'abc',
          setupCode: 'private-code',
          joinUrl: 'https://hq.test/private-code',
        }
      },
      'device.pair.setupStatus': () => ({}),
    },
    {
      ...host,
      deviceId: () => 'device-test',
      approve: async (scope) => {
        events.push('approve:' + scope)
        setTimeout(() => {
          focused = true
          events.push('focus')
        }, 80)
        await host.approve(scope)
      },
      reveal: async () => {
        events.push('reveal')
      },
    },
  )
  const panel = await wb.open('pairing')
  await wb.apply(panel, 'Pair a new device', { access: 'node', link: 'true' })
  assert.deepEqual(events, ['approve:pairing', 'focus', 'gateway', 'reveal'])
})
