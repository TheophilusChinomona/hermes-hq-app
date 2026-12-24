import test from 'node:test'
import assert from 'node:assert/strict'
import { chatApproval } from '../electron/chatApprovals'
import { offersPreapproved } from '../src/shared/chatApprovals'
import { allowsRead } from '../src/shared/readOnly'

const catalog = (detail: string) => ({ pairs: [['/approvals', detail]] })
const newer = 'Show or set the approval mode (usage: /approvals [manual|smart|off|preapproved])'
const target = { profile: 'ivy', sid: 'chat-1' }

function gateway(detail = newer, refuse = '') {
  const sent: string[] = []
  let on = false
  const client = {
    request: async (method: string, params: { command?: string }) => {
      if (method === 'commands.catalog') return catalog(detail)
      assert.equal(method, 'slash.exec')
      const command = params.command!
      sent.push(command)
      if (command === '/approvals')
        return { output: 'Approval mode: smart (persistent profile setting).' +
          (on ? '\nThis chat: preapproved-only (2 skipped so far). /approvals smart ends it.' : '') }
      if (command === '/approvals preapproved') {
        if (refuse) return { output: refuse }
        on = true
        return { output: 'This chat now runs only preapproved actions.' }
      }
      on = false
      return { output: 'Approval mode: smart\nPreapproved-only is off for this chat.\nSkipped while preapproved-only (2):\n  - command: make demo\n  - file: demo.txt' }
    },
  }
  return { sent, run: (action: 'status' | 'on' | 'off') => chatApproval(client as never, () => true, { ...target, action }) }
}

test('one chat can run only what is approved, and turning it off names the Bot’s own mode', async () => {
  const { run, sent } = gateway()
  assert.deepEqual(await run('status'), { supported: true, on: false, skipped: 0 })
  assert.deepEqual(await run('on'), { supported: true, on: true, skipped: 2 })
  assert.deepEqual(await run('off'), {
    supported: true, on: false, skipped: 0,
    report: 'Skipped while preapproved-only (2):\n  - command: make demo\n  - file: demo.txt',
  })
  assert.deepEqual(sent.filter((line) => line !== '/approvals'), ['/approvals preapproved', '/approvals smart'])
})

test('turning it off when it is already off sends nothing that could change the Bot', async () => {
  const { run, sent } = gateway()
  await run('off')
  assert.deepEqual(sent, ['/approvals'])
})

test('Hermes can refuse, and its reason is shown', async () => {
  await assert.rejects(gateway(newer, 'Approvals are bypassed for this chat.').run('on'), /bypassed for this chat/)
})

test('an older gateway hides the choice and is never sent the command', async () => {
  const old = gateway('Show or set the approval mode (usage: /approvals [manual|smart|off])')
  assert.deepEqual(await old.run('status'), { supported: false, on: false, skipped: 0 })
  await assert.rejects(old.run('on'), /Update Hermes/)
  assert.deepEqual(old.sent, [])
  assert.equal(offersPreapproved({} as never), false)
})

test('a read-only gateway allows only the check', () => {
  assert.equal(allowsRead('chatApproval', { ...target, action: 'status' }), true)
  assert.equal(allowsRead('chatApproval', { ...target, action: 'on' }), false)
})
