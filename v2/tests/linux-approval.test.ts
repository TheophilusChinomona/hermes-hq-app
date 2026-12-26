import assert from 'node:assert/strict'
import Module, { createRequire } from 'node:module'
import test from 'node:test'
import {
  approveWithPolkit,
  LinuxApprovalError,
  polkitPrograms,
  polkitScope,
  type PolkitRun,
  type PolkitRunOptions,
} from '../electron/linuxApproval'
import { workbench } from './support/claw-tools'

const programs = { pkexec: '/usr/bin/pkexec', harmless: '/usr/bin/true' }

test('Linux polkit approval runs a fixed absolute harm-free binary without a shell or user text', async () => {
  const calls: { file: string; args: readonly string[]; options: PolkitRunOptions }[] = []
  let finish!: Parameters<PolkitRun>[3]
  const run: PolkitRun = (file, args, options, done) => {
    calls.push({ file, args, options })
    finish = done
  }
  const pending = approveWithPolkit('reveal', run, { programs, timeout: 5000 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].file, '/usr/bin/pkexec')
  assert.deepEqual(calls[0].args, ['--disable-internal-agent', '/usr/bin/true'])
  assert.equal(calls[0].options.timeout, 5000)
  assert.equal(calls[0].options.killSignal, 'SIGKILL')
  assert.deepEqual(calls[0].options.env, { PATH: '/usr/bin:/bin' })
  assert.ok(calls[0].args.every((arg) => arg.startsWith('--') || arg.startsWith('/')))
  assert.equal(calls[0].args.some((arg) => /reveal|vault|password/i.test(arg)), false)
  finish(null)
  await pending
})

test('Linux polkit approval denies cancel, refusal, missing agent, missing binary, signals and other exits', async () => {
  for (const scope of ['reveal', 'vault'] as const) {
    assert.equal(polkitScope(scope), true)
  }
  for (const scope of ['terminal', 'deviceAccess', 'phone', 'management', 'gatewayEdit']) {
    assert.equal(polkitScope(scope), false)
  }

  await assert.rejects(approveWithPolkit('reveal', (_file, _args, _options, done) => done({ code: 126 }), { programs }), (error: unknown) => {
    assert.ok(error instanceof LinuxApprovalError)
    assert.equal(error.outcome, 'cancelled')
    return true
  })

  for (const failure of [
    { code: 127 },
    { code: 'ENOENT' },
    { code: 'EACCES' },
    { code: 1 },
    { code: null, signal: 'SIGKILL', killed: true },
    { code: null, signal: null },
  ]) {
    await assert.rejects(
      approveWithPolkit('vault', (_file, _args, _options, done) => done(failure), { programs }),
      (error: unknown) => {
        assert.ok(error instanceof LinuxApprovalError)
        assert.equal(error.outcome, 'unavailable')
        return true
      },
    )
  }
})

test('Linux polkit approval denies when the runner throws or times out', async () => {
  await assert.rejects(
    approveWithPolkit('reveal', () => {
      throw Error('spawn failed')
    }, { programs }),
    (error: unknown) => error instanceof LinuxApprovalError && error.outcome === 'unavailable',
  )

  const starting = Date.now()
  await assert.rejects(
    approveWithPolkit('reveal', () => {}, { programs, timeout: 30 }),
    (error: unknown) => error instanceof LinuxApprovalError && error.outcome === 'unavailable',
  )
  assert.ok(Date.now() - starting >= 20, 'must wait for the timeout before refusing')
})

test('Linux polkit programs are absolute and fall back only to fixed paths', () => {
  assert.deepEqual(polkitPrograms(() => true), { pkexec: '/usr/bin/pkexec', harmless: '/usr/bin/true' })
  assert.deepEqual(polkitPrograms((path) => path === '/bin/pkexec' || path === '/usr/bin/true'), {
    pkexec: '/bin/pkexec',
    harmless: '/usr/bin/true',
  })
  assert.deepEqual(polkitPrograms(() => false), { pkexec: '/usr/bin/pkexec', harmless: '/usr/bin/true' })
  for (const value of Object.values(programs)) assert.match(value, /^\//)
})

test('Linux reveal and vault require the system prompt, never the one-click dialog', async () => {
  const previous = process.platform
  const loader = Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown
  }
  const original = loader._load
  const dialogs: { type?: string; message?: string; detail?: string }[] = []
  let dialogChoice = 1
  let approved = 0
  let polkitStarted = 0
  let touchPrompts = 0
  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => true,
    isMaximized: () => false,
  }
  loader._load = (request, parent, isMain) => {
    if (request === 'electron') {
      return {
        app: { isPackaged: false },
        BrowserWindow: { getFocusedWindow: () => win, getAllWindows: () => [win] },
        dialog: {
          showMessageBoxSync: (_win: unknown, options: { type?: string; message?: string; detail?: string }) => {
            dialogs.push(options)
            return dialogChoice
          },
        },
        systemPreferences: {
          canPromptTouchID: () => true,
          promptTouchID: async () => {
            touchPrompts++
          },
        },
      }
    }
    return original(request, parent, isMain)
  }
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
  try {
    const req = createRequire(import.meta.url)
    const { approveDevice, clawApprovalScope } = req('../electron/deviceApproval') as typeof import('../electron/deviceApproval')
    assert.equal(clawApprovalScope('reveal'), 'gatewayReveal')
    assert.equal(clawApprovalScope('pairing'), 'gatewayPairing')
    assert.equal(clawApprovalScope(), 'gatewayEdit')

    await approveDevice('reveal', (_file, _args, _options, done) => {
      polkitStarted++
      done(null)
    })
    await approveDevice('vault', (_file, _args, _options, done) => {
      polkitStarted++
      done(null)
    })
    await approveDevice('gatewayReveal', (_file, _args, _options, done) => {
      polkitStarted++
      done(null)
    })
    await approveDevice('gatewayPairing', (_file, _args, _options, done) => {
      polkitStarted++
      done(null)
    })
    assert.equal(approved, 0)
    assert.equal(polkitStarted, 4)
    assert.equal(dialogs.length, 4)
    assert.equal(dialogs.every((dialog) => dialog.type === 'info'), true)
    assert.match(dialogs[0].message ?? '', /Reveal a saved value/)
    assert.match(dialogs[0].detail ?? '', /administrator password/i)
    assert.match(dialogs[1].message ?? '', /saved passwords/)
    assert.match(dialogs[1].detail ?? '', /administrator password/i)
    assert.match(dialogs[2].message ?? '', /Reveal a saved value/)
    assert.match(dialogs[3].message ?? '', /Create a device invitation/)
    assert.match(dialogs[3].detail ?? '', /administrator password/i)
    assert.equal(touchPrompts, 0)

    // Cancelling HQ's explanation does not start polkit and does not approve.
    dialogChoice = 0
    const before = polkitStarted
    await assert.rejects(
      approveDevice('reveal', () => {
        polkitStarted++
      }),
      /Device approval cancelled/,
    )
    assert.equal(polkitStarted, before)
    dialogChoice = 1

    await assert.rejects(
      approveDevice('reveal', (_file, _args, _options, done) => {
        polkitStarted++
        done({ code: 126 })
      }),
      /Device approval cancelled/,
    )
    await assert.rejects(
      approveDevice('vault', (_file, _args, _options, done) => {
        polkitStarted++
        done({ code: 127 })
      }),
      /Administrator approval was not granted.*polkit and an authentication agent.*administrator password/,
    )
    assert.equal(approved, 0)
    assert.equal(touchPrompts, 0)

    // Other scopes still use the explicit Linux confirmation dialog.
    const beforeOther = dialogs.length
    await approveDevice('management')
    assert.equal(dialogs.length, beforeOther + 1)
    assert.equal(dialogs.at(-1)?.type, 'warning')
    assert.match(dialogs.at(-1)?.message ?? '', /Allow OpenClaw management access/)
  } finally {
    loader._load = original
    Object.defineProperty(process, 'platform', { value: previous, configurable: true })
  }
})

test('OpenClaw saved-value reveals ask for reveal approval while ordinary edits keep their approval', async () => {
  const approvals: (string | undefined)[] = []
  const a = workbench(
    {
      'secrets.store.list': () => ({
        entries: [{ name: 'PATH', kind: 'env', value: '/Users/me/bin' }],
      }),
      'secrets.store.delete': () => ({ ok: true }),
      'config.get': () => ({
        hash: 'v1',
        sourceConfig: { env: { PATH: '/Users/me/bin' } },
      }),
    },
    {
      approve: async (scope) => {
        approvals.push(scope)
      },
      reveal: async () => {},
    },
  )
  const secretsPanel = await a.open('secrets')
  await a.apply(secretsPanel, 'Show value')
  assert.deepEqual(approvals, ['reveal'])
  const freshSecrets = await a.open('secrets')
  await a.apply(freshSecrets, 'Delete entry')
  assert.deepEqual(approvals, ['reveal', undefined])

  const configPanel = await a.open('configuration')
  await a.apply(configPanel, 'Show PATH')
  assert.deepEqual(approvals, ['reveal', undefined, 'reveal'])
})

test('OpenClaw pairing asks for pairing approval and waits for focus before creating a code', async () => {
  const events: string[] = []
  let focused = false
  const a = workbench(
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
      approve: async (scope) => {
        events.push('approve:' + scope)
        setTimeout(() => {
          focused = true
          events.push('focus')
        }, 60)
        const { waitForFocus } = await import('../electron/focusWait')
        await waitForFocus(() => focused)
      },
      reveal: async () => {
        events.push('reveal')
      },
    },
  )
  const panel = await a.open('pairing')
  await a.apply(panel, 'Pair a new device', { access: 'node', link: 'true' })
  assert.deepEqual(events, ['approve:pairing', 'focus', 'gateway', 'reveal'])
})
