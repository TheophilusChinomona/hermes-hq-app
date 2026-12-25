import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agentOperations } from '../electron/agent'
import { localSource } from '../electron/connection'
import { Profiles } from '../electron/profiles'

test(
  'Hermes Kanban protects the default board, tracks dependency links and stores evidence only on its card',
  { skip: !localSource() },
  async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-kanban-')))
    const keys = [
      'HERMES_HOME',
      'HERMES_KANBAN_HOME',
      'HERMES_KANBAN_DB',
      'HERMES_KANBAN_ATTACHMENTS_ROOT',
      'HERMES_KANBAN_BOARD',
    ]
    const originals = keys.map((k) => process.env[k])
    try {
      for (const k of keys) delete process.env[k]
      process.env.HERMES_HOME = home
      process.env.HERMES_KANBAN_HOME = home
      await writeFile(join(home, 'config.yaml'), 'agent:\n  max_turns: 1\n')
      const profiles = new Profiles(() => {
        throw Error('No live sessions in Kanban tests')
      })
      const profile = 'default'
      profiles.rows.set(profile, { name: profile, path: home })
      const ops = agentOperations(profiles)
      const first = await ops.agentBoard({ profile })
      assert.equal(first.board, 'default')
      await assert.rejects(
        ops.agentBoard({
          profile,
          board: 'default',
          manage: { action: 'remove', revision: first.revision, confirm: 'default' },
        }),
        /default board/,
      )
      const created = await ops.agentBoard({ profile, newBoard: { slug: 'review', name: 'Design review' } })
      const request = { profile, board: created.board }
      const renamed = await ops.agentBoard({
        ...request,
        manage: { action: 'rename', revision: created.revision, name: 'Print' },
      })
      assert.equal(renamed.boards.find((b) => b.slug === 'review')?.name, 'Print')
      await assert.rejects(
        ops.agentBoard({
          ...request,
          manage: { action: 'archive', revision: created.revision, confirm: 'review' },
        }),
        /board changed/,
      )
      const ready = await ops.agentBoard({
        ...request,
        create: {
          instance: renamed.instance,
          id: randomUUID(),
          title: 'Proof colors',
          body: '',
          lane: 'ready',
          priority: 4,
          assignee: profile,
          skills: ['sample-skill'],
          goalMode: true,
        },
      })
      const [parent] = ready.tasks
      assert.equal(parent.status, 'ready')
      assert.equal(parent.assignee, profile)
      assert.equal(parent.priority, 4)
      // Assigning the worker or retrying a create is not permission to queue it.
      const parked = { instance: renamed.instance, id: randomUUID(), title: 'Wait for paper', body: '', assignee: profile }
      const firstSave = await ops.agentBoard({ ...request, create: parked })
      const draft = firstSave.tasks.find((task) => task.title === parked.title)!
      assert.equal(draft.status, 'blocked')
      const replay = await ops.agentBoard({ ...request, create: parked })
      assert.deepEqual(
        replay.tasks.filter((task) => task.title === parked.title),
        [draft],
      )
      const triage = await ops.agentBoard({
        ...request,
        create: { instance: renamed.instance, id: randomUUID(), title: 'Check materials', body: '', lane: 'triage', assignee: profile },
      })
      assert.equal(triage.tasks.find((task) => task.title === 'Check materials')?.status, 'triage')
      const linked = await ops.agentBoard({
        ...request,
        create: { instance: renamed.instance, id: randomUUID(), title: 'Approve drawing', body: '', lane: 'ready', parents: [parent.id] },
      })
      const child = linked.tasks.find((t) => t.title === 'Approve drawing')!
      assert.equal(child.status, 'todo')
      const scope = { ...request, id: parent.id }
      const detail = await ops.agentTask(scope)
      assert.deepEqual(detail.skills, ['sample-skill'])
      assert.equal(detail.goalMode, true)
      assert.equal(detail.children[0].id, child.id)
      const waiting = await ops.agentTask({ ...request, id: child.id })
      assert.equal(waiting.parents[0].id, parent.id)
      await assert.rejects(
        ops.agentTask({
          ...request,
          id: child.id,
          change: { action: 'move', lane: 'ready', revision: waiting.revision },
        }),
        /dependencies/,
      )
      const bytes = Buffer.from('Sample text').toString('base64')
      const attached = await ops.agentTask({
        ...scope,
        change: { action: 'attach', revision: detail.revision, name: 'Proof.txt', data: bytes },
      })
      assert.equal(attached.files[0].name, 'Proof.txt')
      assert.ok(attached.events.some((e) => e.kind === 'attached'))
      const file = attached.files[0].id
      assert.equal((await ops.agentCardEvidence({ ...scope, file })).data, bytes)
      await assert.rejects(ops.agentCardEvidence({ ...request, id: child.id, file }), /attachment/)
      await assert.rejects(
        ops.agentTask({
          ...scope,
          change: { action: 'attach', revision: attached.revision, name: '../Proof.txt', data: bytes },
        }),
        /Select a file/,
      )
      await assert.rejects(ops.agentCardEstimate({ ...scope, revision: 'stale' }), /changed/)
      const blocked = await ops.agentTask({
        ...scope,
        change: { action: 'block', revision: attached.revision, text: 'Needs review' },
      })
      assert.equal(blocked.status, 'blocked')
      await assert.rejects(
        ops.agentTask({ ...scope, change: { action: 'unblock', revision: attached.revision } }),
        /task changed/,
      )
      await assert.rejects(
        ops.agentTask({ ...scope, change: { action: 'delete', revision: blocked.revision } }),
        /Archive this card/,
      )
      assert.equal((await ops.agentTask(scope)).status, 'blocked')
      const spare = (await ops.agentBoard({ ...request, create: { instance: renamed.instance, id: randomUUID(), title: 'Spare card', body: '' } })).saved!
      const spareScope = { ...request, id: spare.id }
      const open = await ops.agentTask(spareScope)
      assert(open.createdAt && open.createdBy === 'user')
      assert.equal((await ops.agentTask({ ...spareScope, change: { action: 'delete', revision: open.revision, from: open.status } })).status, 'deleted')
      await assert.rejects(ops.agentTask(spareScope), /no longer on the board/)
      const requeued = await ops.agentTask({
        ...scope,
        change: { action: 'requeue', revision: blocked.revision, text: 'Ready for review' },
      })
      assert.equal(requeued.status, 'ready')
      assert.ok(requeued.comments.some((c) => c.body === 'Ready for review'))
      const finished = await ops.agentTask({
        ...scope,
        change: { action: 'complete', revision: requeued.revision, text: 'Looks good' },
      })
      assert.equal(finished.status, 'done')
      const archived = await ops.agentTask({
        ...scope,
        change: { action: 'archive', revision: finished.revision },
      })
      assert.equal(archived.status, 'archived')
      assert.equal(archived.restoreLane, 'done')
      const undo = () => ops.agentTask({
        ...scope, change: { action: 'restore', revision: archived.revision, lane: 'done' },
      })
      await assert.rejects(ops.agentTask({
        ...scope, change: { action: 'restore', revision: archived.revision, lane: 'ready' },
      }), /original stage/)
      const back = await undo()
      assert.equal(back.status, 'done')
      assert.equal(back.result, finished.result)
      assert.deepEqual(back.runs, finished.runs)
      assert.deepEqual(back.files, finished.files)
      assert.deepEqual(back.comments, finished.comments)
      assert.equal(back.restoreLane, null)
      await ops.agentTask({ ...scope, change: { action: 'archive', revision: back.revision } })
      await assert.rejects(undo(), /task changed/)
      const archive = await ops.agentBoard({ ...request, archived: true })
      assert.equal(archive.tasks.length, 1)
      await assert.rejects(ops.agentBoard({ ...request,
        manage: { action: 'archive', revision: renamed.revision, confirm: 'review' },
      }), /board changed/)
      const restored = await ops.agentBoard({
        ...request,
        manage: { action: 'archive', revision: archive.revision, confirm: 'review' },
      })
      assert.equal(restored.board, 'default')
      assert.equal((await ops.agentBoard(request)).board, 'default')
    } finally {
      keys.forEach((k, i) => {
        const v = originals[i]
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      })
      await rm(home, { recursive: true, force: true, maxRetries: 3 })
    }
  },
)
