import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'

type MockWindow = {
  win: Electron.BrowserWindow
  focus: (value: boolean) => void
  destroy: () => void
  visible: (value: boolean) => void
}
function mockWindow(focused = true): MockWindow {
  let isFocused = focused
  let destroyed = false
  let isVisible = true
  const win = {
    isDestroyed: () => destroyed,
    isVisible: () => isVisible,
    isFocused: () => isFocused,
    once() {},
    off() {},
  }
  return {
    win: win as unknown as Electron.BrowserWindow,
    focus: (value) => {
      isFocused = value
    },
    destroy: () => {
      destroyed = true
    },
    visible: (value) => {
      isVisible = value
    },
  }
}

let electronWindow: Electron.BrowserWindow | null = null
let touchReasons: string[] = []
let canTouch = true
let touch: (reason?: string) => Promise<void> = async () => {}
let approvals: string[] = []
let approve: (scope: string) => Promise<void> = async () => {}

const loader = Module as unknown as {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown
}
const original = loader._load
loader._load = (request, parent, isMain) => {
  if (request === 'electron') {
    return {
      app: { isPackaged: false },
      BrowserWindow: {
        getFocusedWindow: () => electronWindow,
        getAllWindows: () => (electronWindow ? [electronWindow] : []),
      },
      dialog: {
        showMessageBoxSync: () => 1,
        showMessageBox: async () => ({ response: 0 }),
      },
      systemPreferences: {
        canPromptTouchID: () => canTouch,
        promptTouchID: async (reason?: string) => {
          touchReasons.push(reason ?? '')
          await touch(reason)
        },
      },
      clipboard: { writeText: async () => {}, readText: async () => '' },
      nativeImage: {},
      shell: {},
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
        await approve(scope)
      },
      clawApprovalScope: (scope?: 'reveal' | 'pairing') =>
        scope === 'reveal' ? 'gatewayReveal' : scope === 'pairing' ? 'gatewayPairing' : 'gatewayEdit',
    }
  }
  return original(request, parent, isMain)
}
const req = createRequire(import.meta.url)
let hostModule: typeof import('../electron/claw/host')
let deviceApproval: typeof import('../electron/deviceApproval')
let terminalAccessModule: typeof import('../electron/terminalAccess')
try {
  hostModule = req('../electron/claw/host')
  deviceApproval = req('../electron/deviceApproval')
  terminalAccessModule = req('../electron/terminalAccess')
} finally {
  loader._load = original
}

function setPlatform(platform: NodeJS.Platform) {
  const previous = process.platform
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  return () => Object.defineProperty(process, 'platform', { value: previous, configurable: true })
}
const account = () => ({
  base: 'https://gateway.test',
  device: {} as import('../electron/openClawTransport').OpenClawCredentials,
})

for (const [label, platform] of [
  ['macOS', 'darwin'],
  ['Windows', 'win32'],
] as const) {
  test(`${label}: OpenClaw approval keeps the upstream plain path without waiting for focus`, async () => {
    const restore = setPlatform(platform)
    try {
      approvals = []
      const first = mockWindow(false)
      const replacement = mockWindow(false)
      let owner: Electron.BrowserWindow | null = first.win
      approve = async () => {
        first.destroy()
        owner = replacement.win
      }
      const host = hostModule.clawHost(() => owner, account)
      const start = Date.now()
      await host.approve('reveal')
      assert.ok(Date.now() - start < 300, 'must not wait 600 ms for focus')
      await host.approve('pairing')
      assert.deepEqual(approvals, ['gatewayEdit', 'gatewayEdit'])

      owner = null
      approve = async () => {}
      const startNoWindow = Date.now()
      await host.approve()
      assert.ok(Date.now() - startNoWindow < 300)
      assert.deepEqual(approvals, ['gatewayEdit', 'gatewayEdit', 'gatewayEdit'])
    } finally {
      restore()
    }
  })

  test(`${label}: deviceSheet keeps upstream timing and does not refuse when focus stays away`, async () => {
    const restore = setPlatform(platform)
    try {
      const away = mockWindow(true)
      electronWindow = away.win
      touch = async () => away.focus(false)
      const sheet = deviceApproval.deviceSheet(() => true)
      const start = Date.now()
      await sheet.approve()
      const elapsed = Date.now() - start
      assert.ok(elapsed >= 540, `must wait about 600 ms, waited ${elapsed} ms`)
      assert.ok(elapsed < 1200)

      const late = mockWindow(true)
      electronWindow = late.win
      touch = async () => {
        late.focus(false)
        setTimeout(() => late.focus(true), 80)
      }
      const lateSheet = deviceApproval.deviceSheet(() => true)
      const lateStart = Date.now()
      await lateSheet.approve()
      assert.ok(Date.now() - lateStart < 550)

      const unfocused = mockWindow(false)
      electronWindow = unfocused.win
      assert.throws(
        () => deviceApproval.deviceSheet(() => true),
        (error: unknown) => error instanceof Error && error.message === 'Return to this Bot before continuing.',
      )

      touch = async () => {
        throw Error('cancel')
      }
      await assert.rejects(
        deviceApproval.approveDevice('reveal'),
        (error: unknown) => error instanceof Error && error.message === 'Device approval cancelled.',
      )
      await assert.rejects(
        deviceApproval.approveDevice('terminal'),
        (error: unknown) => error instanceof Error && error.message === 'Terminal stayed locked.',
      )
      canTouch = false
      await assert.rejects(
        deviceApproval.approveDevice('reveal'),
        (error: unknown) =>
          error instanceof Error && error.message === 'Unlock isn’t available. Check device sign-in in System Settings.',
      )
      canTouch = true
    } finally {
      touch = async () => {}
      canTouch = true
      restore()
    }
  })

  test(`${label}: Terminal settle keeps upstream timing and does not refuse when focus stays away`, async () => {
    const restore = setPlatform(platform)
    try {
      const away = mockWindow(false)
      const terminal = terminalAccessModule.terminalAccess(() => away.win, () => '', () => false)
      const start = Date.now()
      await terminal.settle()
      const elapsed = Date.now() - start
      assert.ok(elapsed >= 540, `must wait about 600 ms, waited ${elapsed} ms`)
      assert.ok(elapsed < 1200)

      touchReasons = []
      touch = async () => away.focus(false)
      const unlockStart = Date.now()
      await terminal.unlock()
      assert.ok(Date.now() - unlockStart >= 540)
      assert.deepEqual(touchReasons, ['unlock Terminal'])

      const late = mockWindow(false)
      setTimeout(() => late.focus(true), 80)
      const lateStart = Date.now()
      await terminalAccessModule.terminalAccess(() => late.win, () => '', () => false).settle()
      assert.ok(Date.now() - lateStart < 550)

      touch = async () => {
        throw Error('cancel')
      }
      await assert.rejects(
        terminal.unlock(),
        (error: unknown) => error instanceof Error && error.message === 'Terminal stayed locked.',
      )
    } finally {
      touch = async () => {}
      restore()
    }
  })
}

test('Linux OpenClaw approval refuses when the original gateway window closes during the prompt', async () => {
  const restore = setPlatform('linux')
  try {
    for (const scope of ['reveal', 'pairing'] as const) {
      approvals = []
      const original = mockWindow(true)
      const replacement = mockWindow(true)
      let owner: Electron.BrowserWindow | null = original.win
      approve = async () => {
        original.destroy()
        owner = replacement.win
        replacement.focus(true)
      }
      const host = hostModule.clawHost(() => owner, account)
      const start = Date.now()
      await assert.rejects(
        host.approve(scope),
        (error: unknown) =>
          error instanceof Error && error.message === 'Return to this gateway window to continue.',
      )
      assert.ok(Date.now() - start < 300, 'must refuse instead of approving the replacement window')
      assert.deepEqual(approvals, [scope === 'reveal' ? 'gatewayReveal' : 'gatewayPairing'])
    }
  } finally {
    approve = async () => {}
    restore()
  }
})

test('Linux OpenClaw approval started from a separate Settings window waits for it to regain focus', async () => {
  const restore = setPlatform('linux')
  try {
    approvals = []
    const settings = mockWindow(true)
    const main = mockWindow(true)
    let owner: Electron.BrowserWindow | null = settings.win
    approve = async () => {
      settings.focus(false)
      owner = main.win
      setTimeout(() => {
        owner = settings.win
        settings.focus(true)
      }, 80)
    }
    const host = hostModule.clawHost(() => owner, account)
    const start = Date.now()
    await host.approve('reveal')
    assert.ok(Date.now() - start >= 70, 'must wait for the original Settings window to regain focus')
    assert.deepEqual(approvals, ['gatewayReveal'])
  } finally {
    approve = async () => {}
    restore()
  }
})

test('Linux OpenClaw approval refuses when the original window is replaced during the prompt', async () => {
  const restore = setPlatform('linux')
  try {
    approvals = []
    const original = mockWindow(true)
    const replacement = mockWindow(true)
    let owner: Electron.BrowserWindow | null = original.win
    approve = async () => {
      original.focus(false)
      owner = replacement.win
      replacement.focus(true)
    }
    const host = hostModule.clawHost(() => owner, account)
    const start = Date.now()
    await assert.rejects(
      host.approve('pairing'),
      (error: unknown) =>
        error instanceof Error && error.message === 'Return to this gateway window to continue.',
    )
    assert.ok(Date.now() - start >= 540, 'must wait for the original window before refusing')
    assert.deepEqual(approvals, ['gatewayPairing'])
  } finally {
    approve = async () => {}
    restore()
  }
})
