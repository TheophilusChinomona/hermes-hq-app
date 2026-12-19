import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import type { Data } from '../electron/claw/fields'
const a = 'a'.repeat(64),
  b = 'b'.repeat(64)
const setup = (file: Data) => {
  const list = {
    agents: [
      { id: 'main', identity: { name: 'Nova', emoji: '⭐' } },
      { id: 'maple', name: 'Maple' },
    ],
  }
  const f = workbench({
    'agents.list': () => list,
    'agents.update': () => ({}),
    'agents.files.list': ({ agentId }) => ({
      agentId,
      files: [{ name: 'AGENTS.md' }, { name: '../../outside.md' }, { name: 'file.log' }],
    }),
    'agents.files.get': () => ({ file }),
    'agents.files.set': ({ content }) => {
      Object.assign(file, { content, hash: a, missing: false })
      return {}
    },
    'cron.list': () => ({ jobs: [{ id: 'First' }, { agentId: 'maple', name: 'Water garden' }] }),
    'tools.catalog': () => ({ groups: [{ label: 'Plants', tools: [{ name: 'Ferns' }] }] }),
  })
  return { f, list }
}
test('Agent files use a single version condition, preserve whitespace and offer a second review after conflict', async () => {
  const file = { name: 'AGENTS.md', hash: a, content: 'old', missing: true }
  const { f } = setup(file)
  let view = await f.visit(await f.open('agentFiles'), 'Open file')
  const content = '  one\n\n'
  const ticket = await f.review(view, 'Edit file', { content })
  file.content = 'new'
  file.hash = b
  view = (await f.confirm(view, ticket.token)).panel!
  assert.match(JSON.stringify(view), /Compare both versions/)
  assert.equal(f.sent('agents.files.set').length, 0)
  assert.equal(f.actions(view).find((x) => x.label === 'Overwrite file')?.fields[0].initial, content)
  view = await f.apply(view, 'Overwrite file')
  assert.deepEqual(f.sent('agents.files.set'), [
    { agentId: 'main', name: 'AGENTS.md', content, expectedHash: b },
  ])
  assert.match(view.notice!, /Saved/)
  assert.equal(f.state.approvals, 2)
})
test('Creating an absent core file requires an explicit missing precondition. Protected text and invalid hashes cannot become drafts', async () => {
  const file: Data = { missing: true }
  const { f } = setup(file)
  const view = await f.open('agentFiles')
  assert.equal(f.actions(view).filter((a) => a.label === 'Open file').length, 1)
  await f.apply(await f.visit(view, 'Open file'), 'Create file', { content: 'example' })
  assert.deepEqual(f.sent('agents.files.set')[0], {
    agentId: 'main',
    name: 'AGENTS.md',
    content: 'example',
    expectedMissing: true,
  })
  for (const change of [
    { content: 'password=SuperProtected', hash: a },
    { content: '', hash: 'short' },
    { truncated: true, hash: a },
  ]) {
    Object.assign(file, change)
    const result = await f.visit(await f.open('agentFiles'), 'Open file')
    assert.doesNotMatch(JSON.stringify(result), /SuperProtected|Edit file/)
  }
})
test('Agent changes and per-agent catalogs keep the active chat profile. Identity writes wait for a fresh roster', async () => {
  const { f, list } = setup({})
  const other = () => f.open('agentFiles').then((p) => f.visit(p, 'Choose agent', { id: 'maple' }))
  const automations = await f.visit(await other(), 'Agent automations')
  assert.match(JSON.stringify(automations), /Water garden/)
  assert.doesNotMatch(JSON.stringify(automations), /First/)
  assert.match(JSON.stringify(await f.visit(await other(), 'Tool catalog')), /Ferns/)
  assert.deepEqual(f.sent('tools.catalog')[0], { agentId: 'maple', includePlugins: true })
  const panel = await other()
  list.agents[1].name = 'Willow'
  await assert.rejects(f.apply(panel, 'Edit identity', { name: 'Pine' }), /identity changed/)
  assert.equal(f.sent('agents.update').length, 0)
  await f.apply(await other(), 'Edit identity', { name: 'Pine' })
  assert.deepEqual(f.sent('agents.update'), [{ agentId: 'maple', name: 'Pine' }])
  f.state.admin = false
  assert.doesNotMatch(JSON.stringify(await other()), /Edit identity/)
})
test('Workspace follows returned directory children only and reads files without offering writes', async () => {
  const f = workbench({
    'agents.workspace.list': ({ path, offset }) => ({
      path,
      entries: path
        ? [
            { name: 'log.md', path: 'src/log.md' },
            { name: 'outside-workspace.txt', path: 'src/../outside-workspace.txt' },
          ]
        : offset
          ? [{ name: 'Two', path: 'Two' }]
          : [{ kind: 'directory', path: 'src', name: 'src' }],
      totalEntries: 2,
    }),
    'agents.workspace.get': ({ path }) => ({ file: { path, content: '### Example' } }),
    'agents.files.set': () => assert.fail(),
  })
  const root = () => f.open('agentFiles').then((x) => f.visit(x, 'Browse workspace'))
  assert.match(JSON.stringify(await f.visit(await root(), 'Next files')), /Two/)
  assert.deepEqual(f.sent('agents.workspace.list')[1], { agentId: 'main', offset: 1, limit: 200 })
  const sub = await f.visit(await root(), 'Open folder')
  // Generated action UUIDs can contain a short hex word such as "bad".
  assert.doesNotMatch(JSON.stringify(sub), /outside-workspace\.txt|src\/\.\.\//)
  const note = await f.visit(sub, 'Preview file')
  assert.doesNotMatch(JSON.stringify(note), /Edit file/)
  assert.match(JSON.stringify(note), /### Example/)
  assert.deepEqual(f.sent('agents.workspace.get'), [{ agentId: 'main', path: 'src\/log.md' }])
})
