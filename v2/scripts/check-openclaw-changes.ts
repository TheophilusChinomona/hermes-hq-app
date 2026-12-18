// Use only with check-openclaw.ts's loopback gateway. Its home, agent
// workspaces, job store, credentials and model are temporary test fixtures.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { OpenClawChat } from '../electron/openClawChat'
import { clawService } from '../electron/claw'
import type { ClawPanel, ClawTool } from '../src/shared/clawTools'

type Fields = Record<string, string>
export async function checkManagedChanges(chat: OpenClawChat, profile: string, root: string) {
  const wire = chat.tools(profile)
  let writable = true
  let confirming = false
  let approvals = 0
  let output = ''
  const service = clawService(
    (id) => chat.tools(id),
    {
      approve: async () => {
        assert.ok(confirming, 'Device approval must follow an explicit review.')
        approvals++
      },
      open: async () => {
        throw Error('External service in a local test.')
      },
      live: ({ data }) => {
        if (data.kind === 'output') output += Buffer.from(data.data).toString('utf8')
      },
    },
    () => writable,
  )
  const supports = (...methods: string[]) => methods.every((method) => wire.supports(method))
  const page = async (section: ClawTool) => {
    const { panel } = await service.run({ action: 'page', section, profile })
    assert.ok(panel)
    return panel
  }
  const rows = (p: ClawPanel) => p.groups.flatMap((g) => g.rows)
  const action = (p: ClawPanel, label: string, target = '') => {
    const found = rows(p)
      .filter((row) => !target || row.title === target || row.detail?.includes(target))
      .flatMap((row) => row.actions ?? [])
      .filter((a) => a.label === label)
    assert.equal(
      found.length,
      1,
      p.title +
        ': expected one ' +
        label +
        ' for ' +
        target +
        ', got ' +
        rows(p)
          .flatMap((r) => r.actions?.map((a) => a.label))
          .join(', '),
    )
    return found[0]
  }
  const visit = async (p: ClawPanel, label: string, target = '', values: Fields = {}) => {
    const { id } = action(p, label, target)
    const { panel } = await service.run({ action: 'visit', profile, page: p.id, id, values })
    assert.ok(panel)
    return panel
  }
  const review = async (p: ClawPanel, label: string, changes: Fields = {}, target = '') => {
    const a = action(p, label, target)
    const values = Object.fromEntries(a.fields.map((f) => [f.key, f.initial ?? f.options?.[0]?.[0] ?? '']))
    for (const key of Object.keys(changes)) assert.ok(Object.hasOwn(values, key), label + ': missing ' + key)
    const result = await service.run({
      action: 'review',
      profile,
      page: p.id,
      id: a.id,
      values: { ...values, ...changes },
    })
    assert.ok(result.review)
    return result.review
  }
  const confirm = async (p: ClawPanel, token: string) => {
    const input = { action: 'confirm' as const, profile, page: p.id, token }
    confirming = true
    try {
      const result = await service.run(input)
      assert.ok(result.panel)
      await assert.rejects(service.run(input), 'A used review must never run twice.')
      return result.panel
    } finally {
      confirming = false
    }
  }
  const change = async (p: ClawPanel, label: string, fields: Fields = {}, target = '') =>
    confirm(p, (await review(p, label, fields, target)).token)
  try {
    if (supports('cron.list', 'cron.add', 'cron.update', 'cron.remove')) {
      const name = 'Fictional library hours'
      const values = {
        name,
        description: 'Original opening hours',
        enabled: 'false',
        mode: 'none',
        target: 'isolated',
        schedule: 'every 2h',
        prompt: 'Read the fictional opening hours.',
      }
      const start = await page('schedules')
      assert.ok(!rows(start).some((r) => r.title === name))
      const { token } = await review(start, 'New job', values)
      await service.run({ action: 'cancel', profile, page: start.id, token })
      await assert.rejects(
        service.run({ action: 'confirm', profile, page: start.id, token }),
        /review the action again/,
      )
      assert.equal(approvals, 0)
      assert.ok(!rows(await page('schedules')).some((r) => r.title === name))
      await change(await page('schedules'), 'New job', values)
      const created = await page('schedules')
      const paused = (p: ClawPanel) =>
        p.groups.find((g) => g.title === 'Paused')?.rows.filter((r) => r.title === name)
      assert.equal(paused(created)?.length, 1)
      const job = await visit(created, 'Open job', name)
      const stale = await visit(await page('schedules'), 'Open job', name)
      const old = await review(stale, 'Edit schedule', { schedule: 'every 1h' })
      await change(job, 'Edit schedule', { schedule: 'every 3h', description: '' })
      await assert.rejects(confirm(stale, old.token), /schedule or its owner changed/)
      const saved = await page('schedules')
      assert.match(paused(saved)?.[0]?.detail ?? '', /every 3h/)
      const detail = await visit(saved, 'Open job', name)
      assert.equal(
        action(detail, 'Edit schedule').fields.find((f) => f.key === 'description')?.initial ?? '',
        '',
      )
      const instructions = 'Check the reading room hours.'
      await change(detail, 'Edit instructions', { prompt: instructions })
      const updated = await visit(await page('schedules'), 'Open job', name)
      assert.equal(
        action(updated, 'Edit instructions').fields.find((f) => f.key === 'prompt')?.initial,
        instructions,
      )
      await change(updated, 'Delete job')
      assert.ok(!rows(await page('schedules')).some((r) => r.title === name))
      console.log(
        'Verified paused job creation, review cancellation, edit, stale refusal, readback and removal.',
      )
    }
    if (supports('agents.create', 'agents.delete', 'agents.files.get', 'agents.files.set')) {
      const name = 'librarian',
        workspace = join(root, 'librarian')
      const current = await page('agentManager')
      const agent = (p: ClawPanel) => rows(p).find((r) => r.detail?.includes('@' + name))
      assert.ok(!agent(current))
      await change(current, 'Create agent', { name, workspace })
      const manage = async () => visit(await page('agentManager'), 'Manage agent', '@' + name)
      const core = async () => visit(await manage(), 'Identity and files')
      const file = async (name: string) => visit(await core(), 'Open file', name)
      const soul = await file('SOUL.md')
      const edit = rows(soul).some((r) => r.actions?.some((a) => a.label === 'Create file'))
        ? 'Create file'
        : 'Edit file'
      const content = 'Keep the fictional library calendar up to date.'
      await change(soul, edit, { content })
      assert.equal(await readFile(join(workspace, 'SOUL.md'), 'utf8'), content)
      assert.equal(action(await file('SOUL.md'), 'Edit file').fields[0].initial, content)
      await change(await manage(), 'Delete agent', { confirm: name, files: 'false' })
      assert.ok(!agent(await page('agentManager')))
      assert.equal(await readFile(join(workspace, 'SOUL.md'), 'utf8'), content)
      console.log(
        'Verified agent creation, instruction editing and readback, and deletion retaining its workspace.',
      )
    }
    if (supports('projects.list', 'projects.register', 'projects.remove')) {
      const name = 'Library catalog',
        target = join(root, 'catalog')
      const start = await page('projects')
      const projects = (p: ClawPanel) =>
        rows(p)
          .filter((r) => r.actions?.some((a) => a.label === 'Remove project'))
          .map((r) => [r.title, r.detail])
          .sort()
      const before = projects(start)
      assert.ok(!rows(start).some((r) => r.title === name || r.detail?.includes(target)))
      await change(start, 'Register folder', { target, name }, 'Connect a repository')
      const registered = await page('projects')
      assert.ok(rows(registered).some((r) => r.title === name && r.detail?.includes(target)))
      await change(registered, 'Remove project', { mode: 'registry' }, target)
      assert.deepEqual(projects(await page('projects')), before)
      assert.equal(await readFile(join(target, 'hours.txt'), 'utf8'), 'Tuesday\n')
      console.log('Verified project registration and removal with the checkout and file preserved.')
    }
    if (supports('terminal.list', 'terminal.open', 'terminal.input', 'terminal.attach', 'terminal.close')) {
      const terminals = async () => visit(await page('liveWorkspace'), 'Terminal')
      const start = await terminals()
      assert.ok(!rows(start).some((r) => r.actions?.some((a) => a.label === 'End terminal')))
      const live = await change(start, 'New terminal')
      assert.equal(live.live?.kind, 'terminal')
      const stream = (input: import('../src/shared/clawLive').LiveAction) =>
        service.stream({ profile, page: live.id, input })
      await stream({ action: 'start' })
      await stream({ action: 'resize', size: { cols: 89, rows: 27 } })
      await stream({ action: 'keys', value: "printf '%s%s\\n' 'lime-' 'blossom'\r" })
      for (let n = 0; n < 50 && !output.includes('lime-blossom'); n++) await delay(100)
      assert.ok(output.includes('lime-blossom'), 'Missing fixture output from the gateway terminal.')
      await service.run({ action: 'close', profile, page: live.id })
      await assert.rejects(stream({ action: 'keys', value: 'x' }))
      const list = await terminals()
      const reconnect = rows(list)
        .flatMap((r) => r.actions ?? [])
        .filter((a) => a.label === 'Attach' || a.label === 'Take over')
      assert.equal(reconnect.length, 1, 'Only the terminal created in this fixture may be reattached.')
      const again = await change(list, reconnect[0].label)
      assert.equal(again.live?.kind, 'terminal')
      output = ''
      const restored = (input: import('../src/shared/clawLive').LiveAction) =>
        service.stream({ profile, page: again.id, input })
      await restored({ action: 'start' })
      assert.ok(output.includes('lime-blossom'), 'The terminal did not replay its earlier output.')
      await restored({ action: 'keys', value: "printf '%s%s\\n' 'cherry-' 'blossom'\r" })
      for (let n = 0; n < 50 && !output.includes('cherry-blossom'); n++) await delay(100)
      assert.ok(output.includes('cherry-blossom'))
      writable = false
      service.closeLive()
      await assert.rejects(restored({ action: 'keys', value: 'x' }), /selection changed/)
      assert.ok(rows(await page('liveWorkspace')).some((row) => row.title === 'Management access required'))
      writable = true
      await assert.rejects(restored({ action: 'keys', value: 'x' }), /selection changed/)
      await change(await terminals(), 'End terminal')
      assert.ok(!rows(await terminals()).some((r) => r.actions?.some((a) => a.label === 'End terminal')))
      console.log(
        'Verified local terminal input, output, resize, reattachment, replay, permission withdrawal and termination.',
      )
    }
    if (supports('memory.search')) {
      const memory = await page('memorySettings')
      const results = await visit(memory, 'Search memory', '', {
        query: 'windflower',
        source: 'memory',
        minimum: '0',
      })
      assert.ok(
        JSON.stringify(results.groups).includes('reading room has a skylight'),
        'Missing fictional memory result.',
      )
      assert.match(rows(results)[0].detail ?? '', /^1 match ·/)
      assert.doesNotMatch(rows(results)[1].title, /Score \d+\.\d{5}/)
      const source = await visit(results, 'Open source')
      assert.ok(JSON.stringify(source.groups).includes('windflower reading room has a skylight'))
      console.log('Verified local full-text memory search and opening its source.')
    }
    assert.ok(approvals > 0, 'No reviewed local management operation ran on the gateway.')
  } finally {
    service.clear()
  }
}
