import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workbench } from './support/claw-tools'

function fixture() {
  const agents = [
    { id: 'main', name: 'Nova' },
    { id: 'maple', name: 'Maple' },
  ]
  const a = workbench(
    {
      'agents.list': () => ({ defaultId: 'main', agents }),
      'agents.create': (q) => {
        agents.push({ id: String(q.name), name: String(q.name) })
        return { agentId: q.name }
      },
      'agents.files.get': () => ({ file: { name: 'SOUL.md', missing: true } }),
      'agents.files.set': () => ({ ok: true }),
      'agents.delete': (q) => {
        const i = agents.findIndex(a => a.id === q.agentId)
        if (i >= 0) agents.splice(i,1)
        return { ok: i >= 0 }
      },
      'agents.update': () => ({ ok: true }),
      'agent.identity.get': (q) => ({
        agentId: q.agentId,
        avatar: 'data:image/png;base64,AAAA',
        emoji: '🌾',
      }),
    },
    { avatar: async () => 'AAAA' },
  )
  const profile = async (i = 1) => a.visit(await a.open('agentManager'), 'Manage agent', {}, i)
  return { agents, a, profile }
}
test('New agents require device approval. Instructions never replace an existing SOUL.md.', async () => {
  const { a } = fixture()
  const list = await a.open('agentManager')
  await assert.rejects(a.review(list, 'Create agent', { name: '../other' }))
  await assert.rejects(a.apply(list, 'Create agent', { name: 'Maple' }), /already/)
  a.state.approve = false
  await assert.rejects(a.apply(list, 'Create agent', { name: 'studio' }), /cancelled/)
  assert.deepEqual(a.sent('agents.create'), [])
  a.state.approve = true
  const next = await a.apply(list, 'Create agent', {
    name: 'studio',
    model: 'sample/writer',
    soul: 'Print the masthead.\n',
  })
  assert.deepEqual(a.sent('agents.create'), [{ name: 'studio', model: 'sample/writer' }])
  assert.deepEqual(a.sent('agents.files.set'), [
    { agentId: 'studio', name: 'SOUL.md', expectedMissing: true, content: 'Print the masthead.\n' },
  ])
  a.methods['agents.files.get'] = () => ({ file: { name: 'SOUL.md', content: 'Preserve me' } })
  const result = await a.apply(next, 'Create agent', { name: 'junior', soul: 'New' })
  assert.match(result.notice!, /Existing files are preserved/)
  assert.equal(a.sent('agents.files.set').length, 1)
  a.service.clear()
})
test('Agent removal protects the selected and default agent and verifies the target again before action', async () => {
  const { a, agents, profile } = fixture()
  assert.ok(!a.actions(await profile(0)).some((c) => c.label === 'Delete agent'))
  const maple = await profile()
  await assert.rejects(a.review(maple, 'Delete agent', { confirm: 'main' }), /exact/)
  const pending = await a.review(maple, 'Delete agent', { confirm: 'maple', files: 'true' })
  agents[1].name = 'Other'
  await assert.rejects(a.confirm(maple, pending.token), /changed/)
  assert.equal(a.sent('agents.delete').length, 0)
  await a.apply(await profile(), 'Delete agent', { confirm: 'maple' })
  assert.deepEqual(a.sent('agents.delete'), [{ agentId: 'maple', deleteFiles: false }])
  a.service.clear()
})
test('Shared identity uses inline images and cannot be modified with chat-only access', async () => {
  const { a, profile } = fixture()
  const agent = await profile()
  const next = await a.apply(agent, 'Choose photo')
  await a.apply(next, 'Remove photo')
  assert.deepEqual(a.sent('agents.update'), [
    { agentId: 'maple', avatar: 'data:image/jpeg;base64,AAAA' },
    { agentId: 'maple', avatar: '🌾' },
  ])
  a.state.admin = false
  const panel = await profile()
  assert.ok(!a.actions(panel).some((c) => c.edit))
  a.service.clear()
})

test('the agent list can lag a successful write without losing instructions or repeating a request', async () => {
  const { a, agents } = fixture()
  const list = await a.open('agentManager')
  let showing = agents.slice()
  let reads = 0
  a.methods['agents.list'] = () => ({defaultId:'main', agents: ++reads < 3 ? showing : agents})
  const created = await a.apply(list, 'Create agent', { name:'librarian', soul:'Keep the calendar.' })
  assert.match(created.notice!, /Instructions saved/)
  assert.equal(a.sent('agents.create').length,1)
  assert.equal(a.sent('agents.files.set').length,1)
  const agent = await a.visit(created, 'Manage agent', {}, 2)
  showing = agents.slice()
  reads = 0
  const removed = await a.apply(agent, 'Delete agent',{confirm:'librarian'})
  assert.match(removed.notice!, /Agent removed/)
  assert.equal(a.sent('agents.delete').length,1)
  assert.ok(!JSON.stringify(removed).includes('@librarian'))
  a.service.clear()
})

test('a different created agent or foreign file cannot inherit the new instructions', async () => {
  for (const wrong of ['agent', 'file']) {
    const {a} = fixture()
    const start = await a.open('agentManager')
    if (wrong === 'agent') a.methods['agents.create'] = () => ({agentId:'main'})
    else a.methods['agents.files.get'] = () => ({file:{agentId:'maple', name:'SOUL.md', missing:true}})
    const result = await a.apply(start,'Create agent',{name:'librarian', soul:'Calendar'})
    assert.doesNotMatch(result.notice!,/Instructions saved/)
    assert.equal(a.sent('agents.files.set').length,0)
    a.service.clear()
  }
})

test('Bot Info reviews only the selected agent, rechecks access and never changes a session or runtime', async () => {
  const { a, agents } = fixture()
  const profile = 'maple'
  Object.assign(agents[1], { model: { primary: 'studio/writer' }, agentRuntime: 'keep' })
  let available = true
  a.methods['models.list'] = () => ({ models: [{ provider: 'studio', id: 'draft', manualSelectionAllowed: available }] })
  const open = async () => (await a.service.run({ action: 'botModel', profile })).panel!
  const preview = async () => {
    const panel = await open()
    const [action] = a.actions(panel)
    assert.equal(a.actions(panel).length, 1)
    assert.equal(action.fields.find((f) => f.key === 'model')?.initial, 'writer')
    const { review } = await a.service.run({
      action: 'review', profile, page: panel.id, id: action.id, values: { model: 'draft', provider: 'studio' },
    })
    assert.match(review!.explanation, /@maple/)
    return { action: 'confirm', profile, page: panel.id, token: review!.token } as const
  }
  try {
    const changed = await preview()
    agents[1].name = 'Replacement'
    await assert.rejects(a.service.run(changed), /changed/)
    const revoked = await preview()
    a.state.admin = false
    await assert.rejects(a.service.run(revoked), /management/)
    await assert.rejects(open(), /management/)
    a.state.admin = true
    a.state.writable = false
    await assert.rejects(open(), /management/)
    a.state.writable = true
    const blocked = await preview()
    available = false
    await assert.rejects(a.service.run(blocked), /available OpenClaw model/)
    available = true
    const ok = await preview()
    await assert.rejects(a.service.run({ ...ok, profile: 'main' }), /changed/)
    assert.deepEqual(a.sent('agents.update'), [])
    await a.service.run(ok)
    await assert.rejects(a.service.run(ok), /changed/)
    assert.deepEqual(a.sent('agents.update'), [{ agentId: 'maple', model: 'studio/draft' }])
    assert.deepEqual(a.sent('sessions.patch'), [])
    assert.deepEqual(a.sent('config.patch'), [])
    assert.ok(a.sent('models.list').every((q) => q.agentId === profile && !q.sessionKey))
  } finally {
    a.service.clear()
  }
})
