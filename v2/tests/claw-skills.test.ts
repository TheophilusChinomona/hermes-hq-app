import assert from 'node:assert/strict'
import test from 'node:test'
import { workbench } from './support/claw-tools'
import { compareSkill } from '../electron/claw/workshop'
import { skillSlug } from '../electron/claw/library'
import { sessionSource } from '../electron/claw/sessions'
const agentId = 'main'
const sessionKey = 'agent:main:studio'
const ok = () => ({ ok: true })
const sessions = () => ({
  sessions: [
    { key: sessionKey, label: 'Proofs' },
    { key: 'agent:main:cron:job', label: 'Scheduled' },
    { key: 'agent:main:task', source: 'CRON', label: 'Hidden' },
    { key: 'agent:main:sync', sessionId: 'cron_run', label: 'Recurring' },
    { key: 'agent:main:chat', agentId: 'other', label: 'Other agent' },
    { key: 'agent:maple:team', label: 'Another' },
    { key: 'agent:main:subagent:ask', label: 'Child' },
  ],
})
test('tool and pin pickers follow session visibility and agent ownership', async () => {
  for (const [row, key] of [
    [{ kind: 'CRON' }, sessionKey],
    [{ source: 'cron' }, sessionKey],
    [{}, 'agent:main:cron:abc'],
    [{ sessionId: 'cron_x' }, sessionKey],
  ] as const)
    assert.equal(sessionSource(row, key), 'cron')
  const a = workbench({
    'sessions.list': sessions,
    'skills.status': () => ({ skills: [] }),
    'tools.effective': () => ({ agentId, groups: [{ id: 'group', tools: [{ id: 'ink', name: 'Ink' }] }] }),
    'skills.library.list': () => ({ entries: [{ skillId: 'art', slug: 'art', revision: 'v1' }] }),
    'skills.library.activate': ok,
  })
  const panel = await a.open('skillManager')
  const action = a.actions(panel).find((a) => a.label === 'Conversation tools')!
  assert.deepEqual(action.fields[0].options, [[sessionKey, 'Proofs']])
  await a.visit(panel, 'Conversation tools')
  assert.deepEqual(a.sent('tools.effective'), [{ sessionKey, agentId }])
  const list = await a.open('skillLibrary')
  await assert.rejects(a.visit(list, 'Filter library', { session: 'agent:main:cron:job' }), /Choose/)
  const chat = await a.visit(list, 'Filter library', { session: sessionKey })
  await a.apply(chat, 'Pin to conversation')
  assert.deepEqual(a.sent('skills.library.activate'), [
    { action: 'attach', sessionKey, skillId: 'art', revision: 'v1' },
  ])
})
test('library edits send only changed files and retain exact paths and revisions', async () => {
  for (const slug of ['Bad Skill', '-start', 'a'.repeat(64), '../escape'])
    assert.throws(() => skillSlug(slug))
  const entry = { skillId: 'studio', slug: 'studio', revision: 'v2', canEdit: true }
  const files = [
    { path: 'refs/paper.md', content: 'Size' },
    { path: 'scripts/ink.sh', content: 'echo ink', executable: true },
  ]
  const a = workbench({
    'skills.library.list': () => ({ entries: [entry] }),
    'skills.library.read': () => ({ entry, content: 'Paper', files, revisions: [{ revision: 'v1' }] }),
    'skills.library.save': ok,
    'skills.library.mutate': ok,
  })
  let panel = await a.visit(await a.open('skillLibrary'), 'Open studio')
  await assert.rejects(a.review(panel, 'Add support file', { path: '../note.txt' }), /relative/)
  panel = await a.apply(panel, 'Edit file', { content: 'Gloss' })
  const base = { skillId: 'studio', expectedRevision: 'v2', slug: 'studio', content: 'Paper' }
  assert.deepEqual(a.sent('skills.library.save')[0], {
    ...base,
    retainFiles: ['scripts/ink.sh'],
    files: [{ path: 'refs/paper.md', content: 'Gloss', executable: false, encoding: 'utf8' }],
  })
  panel = await a.apply(panel, 'Edit skill', { content: 'Print' })
  assert.deepEqual(a.sent('skills.library.save')[1], {
    ...base,
    content: 'Print',
    retainFiles: files.map((f) => f.path),
  })
  await a.apply(panel, 'Roll back')
  assert.deepEqual(a.sent('skills.library.mutate'), [
    { skillId: 'studio', expectedRevision: 'v2', action: 'rollback', revision: 'v1' },
  ])
})
test('ClawHub installs the returned reference, local installers match missing requirements and secret actions stay private', async () => {
  const skill = {
    name: 'Paper',
    skillKey: 'paper',
    clawhub: { slug: 'paper' },
    missing: { bins: ['ink'] },
    install: [
      { id: 'one', bins: ['ink'] },
      { id: 'two', bins: ['other'] },
    ],
  }
  const a = workbench({
    'skills.status': () => ({ skills: [skill] }),
    'skills.update': ok,
    'skills.install': ok,
    'skills.search': () => ({
      results: [{ slug: 'art', displayName: 'Art', installRef: 'studio/art', version: '2.0' }],
    }),
    'skills.detail': () => ({ installRef: 'owner/art', security: { status: 'ok' } }),
    'skills.library.import': ok,
  })
  const panel = await a.open('skillManager')
  let installed = await a.visit(panel, 'Manage Paper')
  assert.equal(a.actions(installed).filter((c) => c.label === 'Install requirements').length, 1)
  installed = await a.apply(installed, 'Install requirements')
  assert.deepEqual(a.sent('skills.install')[0], {
    agentId,
    name: 'Paper',
    installId: 'one',
    timeoutMs: 90000,
  })
  const privateValue = await a.review(installed, 'Set environment', { env: 'PAPER_KEY=do-not-display' })
  assert.doesNotMatch(JSON.stringify(privateValue), /do-not-display/)
  installed = (await a.confirm(installed, privateValue.token)).panel!
  assert.deepEqual(a.sent('skills.update')[0], { skillKey: 'paper', env: { PAPER_KEY: 'do-not-display' } })
  await a.apply(installed, 'Update from ClawHub')
  assert.deepEqual(a.sent('skills.update')[1], { agentId, source: 'clawhub', slug: 'paper' })
  const hub = await a.visit(await a.open('skillManager'), 'Search ClawHub', { query: 'art' })
  const detail = await a.visit(hub, 'Inspect Art')
  const imported = await a.apply(detail, 'Import to library')
  assert.deepEqual(a.sent('skills.library.import'), [
    { slug: 'art', source: { kind: 'clawhub', slug: 'owner/art', version: '2.0' } },
  ])
  await a.apply(imported, 'Install skill')
  assert.deepEqual(a.sent('skills.install')[1], {
    agentId,
    source: 'clawhub',
    slug: 'owner/art',
    version: '2.0',
    timeoutMs: 90000,
  })
})
test('Workshop compares drafts, prevents stale applies, scopes revision requests and enforces proposal shapes', async () => {
  assert.equal(compareSkill('one\ntwo\nthree', 'one\nnew\nthree'), '  one\n- two\n+ new\n  three')
  assert.equal(compareSkill('a', 'a'), 'No changes.')
  let revisionHash = 'rev1',
    content = 'Old'
  const a = workbench({
    'skills.proposals.list': () => ({
      proposals: [{ id: 'one', skillName: 'Art', status: 'pending' }],
      installedSkills: [{ name: 'Art' }],
    }),
    'skills.proposals.inspect': () => ({
      content: 'New',
      revisionHash,
      record: { status: 'pending', scan: { state: 'ok' }, origin: { sessionKey } },
    }),
    'skills.workshop.read': () => ({ content }),
    'skills.proposals.apply': ok,
    'skills.proposals.requestRevision': ok,
    'skills.proposals.create': ok,
    'skills.proposals.update': ok,
    'sessions.create': ok,
  })
  let panel = await a.open('workshop')
  panel = await a.apply(panel, 'New proposal', { name: 'Ink', content: 'New', description: 'mix' })
  assert.deepEqual(a.sent('skills.proposals.create')[0], {
    agentId,
    name: 'Ink',
    content: 'New',
    description: 'mix',
  })
  const detail = await a.visit(panel, 'Read Art')
  panel = await a.apply(detail, 'Propose changes', { content: 'New' })
  assert.deepEqual(a.sent('skills.proposals.update')[0], { agentId, skillName: 'Art', content: 'New' })
  let draft = await a.visit(panel, 'Review Art')
  assert.match(JSON.stringify(draft), /- Old.*\+ New/)
  revisionHash = 'rev2'
  await assert.rejects(a.apply(draft, 'Apply proposal'), /proposal changed/)
  revisionHash = 'rev1'
  content = 'someone else'
  await assert.rejects(a.apply(draft, 'Apply proposal'), /installed skill changed/)
  content = 'Old'
  draft = await a.apply(draft, 'Request revision', { instructions: 'Change color' })
  assert.equal(a.sent('sessions.create').length, 0)
  const [request] = a.sent('skills.proposals.requestRevision')
  assert.equal(request.sessionKey, sessionKey)
  assert.equal(request.expectedRevisionHash, 'rev1')
  await a.apply(draft, 'Apply proposal')
  assert.deepEqual(a.sent('skills.proposals.apply'), [
    { proposalId: 'one', agentId, expectedRevisionHash: 'rev1' },
  ])
})
