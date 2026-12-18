/** Additional service checks inside scripts/isolated.ts's disposable Hermes home. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Hermes } from '../electron/gateway'
import { projectKey, treeChats } from '../src/shared/projectChats'
import type {
  CompleteSlashResult,
  OptionalProjectResult,
  ProjectResult,
  ProjectsProjectSessionsResult,
} from '../vendor/hermes/gateway-contract.generated'

export async function checkHermesWorkflows(
  service: Hermes,
  dir: string,
  sid: string,
  turn: (text: string, sid: string) => Promise<unknown>,
  attachmentTurns: readonly string[],
) {
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  const profile = 'default'
  assert.equal(service.profiles.rows.get(profile)?.path, join(dir, '.hermes'))
  const files = await Promise.all(
    Array.from({ length: 17 }, async (_, i) => {
      const path = join(dir, 'Sample ' + i + '.txt')
      await writeFile(path, 'Attachment-proof-' + i + '-end')
      return service.files.pick(path)
    }),
  )
  const batch = { profile, fresh: true, text: 'Verify sixteen attachments.', files }
  await assert.rejects(service.send({ ...batch, id: crypto.randomUUID() }), /up to 16 files/)
  assert.equal(attachmentTurns.length, 0)
  const selected = files.slice(0, 16)
  const receipt = await service.send({ ...batch, files: selected, id: crypto.randomUUID() })
  const reopen = () => service.open({ profile, sid: receipt.sid })
  let restored = await reopen()
  for (let i = 0; i < 150 && !restored.rows.some((r) => r.role === 'assistant'); i++) {
    await wait(150)
    restored = await reopen()
  }
  assert.equal(attachmentTurns.length, 1)
  for (let i = 0; i < 16; i++)
    assert.ok(attachmentTurns[0].includes('Attachment-proof-' + i + '-end'), 'lost file ' + i)
  assert.equal(restored.rows.filter((r) => r.role === 'assistant').length, 1)
  const user = restored.rows.find((r) => r.role === 'user')
  assert.equal(user?.text, batch.text)
  assert.deepEqual(
    user?.files?.map((f) => f.name),
    selected.map((f) => f.name),
  )
  console.log(
    'Verified all sixteen attachments with the provider and in reopened history. A seventeenth was refused.',
  )
  const scope = { profile, sid }
  const client = service.client(profile)
  for (const name of [
    'fast',
    'queue',
    'kanban',
    'cron',
    'curator',
    'reasoning',
    'tools',
    'reload',
    'context',
  ]) {
    const text = '/' + name + ' '
    const result = await client.request<CompleteSlashResult>('complete.slash', { session_id: sid, text })
    assert.equal(result.replace_from, text.length, name)
    assert.ok(result.items?.length, name)
  }
  const commands = [
    '/fast status',
    '/insights 7',
    '/toolsets',
    '/cron list',
    '/kanban stats',
    '/curator status',
    '/reasoning low',
    '/reasoning high --global',
    '/reasoning hide',
    '/reasoning show',
    '/reload skills',
  ]
  for (const command of commands) {
    const chat = await service.open(scope)
    const answer = await service.commands.run({
      ...scope,
      command,
      name: command.split(' ')[0].slice(1),
      reviewed: true,
      revision: chat.revision,
      generation: chat.generation,
    })
    assert.ok(answer.kind === 'output' && answer.text.trim(), command)
  }
  assert.equal((await service.open(scope)).rows.filter((r) => r.role === 'user').length, 2)
  assert.equal(
    service.commandHistory.list(profile, sid).filter((r) => r.state === 'done').length,
    commands.length,
  )
  console.log('Verified nine completion spans and eleven reviewed commands on the running Hermes gateway.')

  const plan = { ...scope, action: 'compress' as const, focus: 'Retain titles and dates' }
  const compact = async () => {
    const preview = await service.sessionChange({ ...plan, preview: true })
    assert.equal(preview.status, 'preview')
    assert.match(preview.lines.join('\n'), /Retain titles and dates/)
    const approved = {
      ...plan,
      preview: false as const,
      revision: preview.revision,
      generation: preview.generation,
    }
    const response = await service.sessionChange(approved)
    assert.equal(service.commandHistory.list(profile, sid)[0]?.text, response.notice)
    await assert.rejects(service.sessionChange(approved), /preview compression again/i)
    return response
  }
  const small = await compact()
  assert.equal(small.status, 'noop')
  assert.match(small.notice ?? '', /unchanged/i)
  for (let i = 0; i < 5; i++) await turn('Library story ' + i + '. ' + 'A blue cover. '.repeat(120), sid)
  const large = await compact()
  assert.equal(large.status, 'ok')
  assert.match(large.notice ?? '', /compressed/i)
  assert.ok(((await service.open(scope)).revision ?? 0) > large.revision)
  console.log('Verified preview, no-op and committed compression, retained receipts and duplicate refusal.')

  for (const name of ['Folder project', 'Unfiled project']) {
    const path = name === 'Folder project' ? join(dir, 'Project library') : undefined
    if (path) await mkdir(path)
    const { project } = await client.request<OptionalProjectResult>('projects.create', {
      name,
      folders: path ? [path] : [],
      use: false,
    })
    assert.ok(project)
    const { id } = project
    const appearance = await client.request<ProjectResult>('projects.update', {
      id,
      icon: '📖',
      color: '#336699',
    })
    assert.equal(appearance.project.icon, '📖')
    assert.equal(appearance.project.color?.toLowerCase(), '#336699')
    const input = {
      profile,
      fresh: true,
      project: { id, name, key: projectKey(project, profile) },
      files: [],
      text: 'Check the project proof.',
    }
    const receipt = await service.send({ ...input, id: crypto.randomUUID() })
    assert.ok(receipt.sid)
    if (path) assert.equal(receipt.cwd, path)
    const open = () => service.open({ profile, sid: receipt.sid })
    let chat = await open()
    for (let i = 0; i < 80 && !chat.rows.some((r) => r.role === 'assistant'); i++) {
      await wait(150)
      chat = await open()
    }
    assert.equal(chat.rows.filter((r) => r.role === 'user' && r.text === input.text).length, 1)
    assert.equal(chat.rows.filter((r) => r.role === 'assistant').length, 1)
    if (path) assert.equal(chat.cwd, path)
    const tree = await client.request<ProjectsProjectSessionsResult>('projects.project_sessions', {
      project_id: id,
      session_limit: 200,
    })
    assert.equal(treeChats(tree.project).filter((row) => row.id === receipt.sid).length, 1)
    await client.request('projects.update', { id, name: name + ' renamed' })
    await assert.rejects(service.send({ ...input, id: crypto.randomUUID() }), /project changed/i)
    await client.request('projects.update', { id, name })
    await client.request('projects.archive', { id })
    await assert.rejects(service.send({ ...input, id: crypto.randomUUID() }), /project changed/i)
    await client.request('projects.archive', { id, restore: true })
    assert.equal((await service.project(profile, id, name)).name, name)
    if (path) {
      const next = join(dir, 'Updated library')
      await mkdir(next)
      await client.request('projects.add_folder', { id, path: next, is_primary: true })
      await assert.rejects(service.send({ ...input, id: crypto.randomUUID() }), /project folder changed/i)
    }
    assert.equal((await open()).rows.filter((r) => r.role === 'user').length, 1)
  }
  console.log(
    'Verified project appearance, chat membership, working folders, rename, archive, restore and changed-folder refusal.',
  )
}
