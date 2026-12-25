import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual as equal } from 'node:util'
import {
  normalizeTask,
  serializeTaskFields,
  type HQTask,
  type TaskFields,
  type TaskList,
  type TaskOps,
} from '../src/shared/tasks'
import { GatewayHttpError } from './gatewayHttp'
import { SealedFile, type VaultCipher } from './continuity'

type Operations = {
  [K in 'tasks' | 'taskCreate' | 'taskUpdate']: (q: TaskOps[K][0]) => Promise<TaskOps[K][1]>
}
type Pending = {
  key: string
  id: string
  base?: HQTask
  fields: TaskFields
  timezone?: string
  blocked?: boolean
}
type State = { list?: TaskList; pending: Pending[] }
type Storage = { root: string; cipher: VaultCipher }
const disconnected = (e: unknown) => e instanceof GatewayHttpError && e.status === 0
const conflict = 'This task changed in HQ. Review the latest version before saving.'

// Never replay completion against the next occurrence, or combine two different
// ownership, schedule or goal edits. Merge independent steps by stable ID.
export function mergeTask(base: HQTask, current: HQTask, fields: TaskFields): TaskFields | undefined {
  if (base.id !== current.id || current.rev < base.rev || base.created_at !== current.created_at) return
  const next = { ...fields }
  const groups = [
    ['who', 'bot'],
    ['goal', 'milestone'],
    ['due', 'repeat', 'starts', 'alert'],
  ] as const
  if (fields.steps && (base.who !== current.who || base.bot !== current.bot)) return
  if (
    fields.status &&
    (base.due !== current.due ||
      base.repeat !== current.repeat ||
      base.who !== current.who ||
      base.bot !== current.bot ||
      (base.repeat && current.rev !== base.rev))
  )
    return
  for (const group of groups) {
    if (
      group.some((k) => k in fields) &&
      group.some((k) => !equal(base[k], current[k]) && !equal(current[k], fields[k]))
    )
      return
  }
  for (const key of Object.keys(fields) as (keyof TaskFields)[]) {
    if (equal(fields[key], current[key])) {
      delete next[key]
      continue
    }
    if (equal(base[key], current[key])) continue
    if (key !== 'steps' || !fields.steps) return
    const before = base.steps ?? [],
      theirs = current.steps ?? [],
      ours = fields.steps
    const ids = (rows: typeof ours) => rows.map((r) => r.id)
    if (
      [before, theirs, ours].some(
        (rows) => rows.some((r) => !r.id) || new Set(ids(rows)).size !== rows.length,
      )
    )
      return
    // Use the one side that changed membership/order as the skeleton.
    const changed = !equal(ids(ours), ids(before))
    if (changed && !equal(ids(theirs), ids(before)) && !equal(ids(ours), ids(theirs))) return
    const merged = (changed ? ours : theirs).slice()
    for (const id of new Set([...ids(before), ...ids(ours), ...ids(theirs)])) {
      const b = before.find((s) => s.id === id),
        l = ours.find((s) => s.id === id),
        r = theirs.find((s) => s.id === id)
      if (!equal(l, b) && !equal(r, b) && !equal(l, r)) return
      const value = equal(l, b) ? r : l
      if (value) merged[merged.findIndex((s) => s.id === id)] = value
    }
    next.steps = merged
  }
  return next
}

export function taskOutbox(
  ops: Operations,
  owner: () => string | undefined,
  writable: () => boolean,
  storage?: Storage,
  accessible = () => true,
) {
  let tail = Promise.resolve()
  let identity: string | undefined, file: SealedFile<State> | undefined
  let state: State = { pending: [] }
  function serialize<T>(work: (check: () => void) => Promise<T>, retiring = false) {
    const expected = owner()
    const check = () => {
      if (!retiring && !accessible()) throw Error('Tasks is unavailable on this gateway.')
      if (!expected || owner() !== expected) throw Error('Reconnect to the original gateway to sync Tasks.')
    }
    const run = tail.then(async () => {
      check()
      if (expected !== identity) {
        const nextFile =
          storage &&
          new SealedFile<State>(
            storage.root,
            storage.cipher,
            'task-outbox-' + createHash('sha256').update(expected!).digest('hex'),
          )
        state = nextFile?.read() ?? { pending: [] }
        file = nextFile
        identity = expected
      }
      return work(check)
    })
    tail = run.then(
      () => {},
      () => {},
    )
    return run
  }
  function persist(next: State) {
    file?.save(next)
    state = next
  }
  function preview(row: Pending): HQTask {
    return {
      ...normalizeTask({ ...row.base, ...row.fields, id: row.id, rev: row.base?.rev ?? 0 }),
      queued: true,
    }
  }
  function enqueue(row: Pending) {
    if (!file || !writable() || !state.list || state.list.enabled === false || state.pending.length >= 100)
      throw Error('Keep this draft and reconnect to save it.')
    if (row.fields.repeat?.includes(':') && !state.list.customRepeat) throw Error('Update HQ to use this repeat interval.')
    if (state.pending.some((p) => p.id === row.id)) throw Error('Sync or review the pending edit first.')
    persist({ ...state, pending: [...state.pending, row] })
    return preview(row)
  }
  function show(offline: boolean): TaskList {
    const list = state.list!
    const ids = new Set(state.pending.filter((p) => !p.blocked).map((p) => p.id))
    return {
      ...list,
      offline,
      pendingEdits: state.pending.map((p) => ({
        key: p.key,
        id: p.id,
        title: p.fields.title ?? p.base!.title,
        fields: p.fields,
        blocked: p.blocked,
      })),
      tasks: [
        ...list.tasks.filter((t) => !ids.has(t.id)),
        ...state.pending.filter((p) => !p.blocked).map(preview),
      ],
    }
  }
  async function sync(profile: string, check: () => void) {
    let list: TaskList
    try {
      list = await ops.tasks({ profile })
    } catch (e) {
      check()
      if (disconnected(e) && state.list) return show(true)
      throw e
    }
    check()
    state = { ...state, list }
    if (storage && state.pending.length && writable() && list.enabled !== false) {
      for (const row of state.pending.slice()) {
        if (row.blocked) continue
        check()
        if (!writable()) break
        const current = list.tasks.find((t) => t.id === row.id)
        const fields = row.base ? current && mergeTask(row.base, current, row.fields) : row.fields
        const block = () =>
          persist({
            ...state,
            pending: state.pending.map((p) => (p.key === row.key ? { ...p, blocked: true } : p)),
          })
        if (!fields) {
          block()
          continue
        }
        // POST has no server idempotency guarantee. Persist the uncertain state
        // before dispatch, so a lost response or a crash never duplicates a task.
        if (!row.base) block()
        let saved: HQTask
        try {
          const q = { profile, fields, timezone: row.timezone }
          saved = row.base
            ? Object.keys(fields).length
              ? await ops.taskUpdate({ ...q, id: row.id, rev: current!.rev })
              : current!
            : await ops.taskCreate(q)
        } catch (e) {
          check()
          if (disconnected(e)) return show(true)
          block()
          continue
        }
        check()
        list = { ...list, tasks: [...list.tasks.filter((t) => t.id !== saved.id), saved] }
        persist({ list, pending: state.pending.filter((p) => p.key !== row.key) })
      }
    }
    // Lack of encrypted cache space must not disable online reads.
    try {
      file?.save(state)
    } catch {
      /* enqueue still requires a successful durable write */
    }
    return show(false)
  }
  return {
    // Keep unsent changes local, but never serve revoked rows on the next offline launch.
    forgetTaskList: () => serialize(async () => {
      state = { pending: state.pending }
      file?.save(state)
    }, true),
    tasks: ({ profile }: TaskOps['tasks'][0]) => serialize((check) => sync(profile, check)),
    reconnect: () =>
      serialize(async (check) => {
        if (state.pending.some((p) => !p.blocked)) return sync('default', check)
      }),
    discardTaskEdit: ({ key }: { key: string }) =>
      serialize(async () => {
        if (!writable()) throw Error('This gateway is read-only.')
        persist({ ...state, pending: state.pending.filter((row) => row.key !== key) })
      }),
    taskCreate: (q: TaskOps['taskCreate'][0]) =>
      serialize(async (check) => {
        const fields = serializeTaskFields(q.fields)
        if (!fields.title || fields.status || fields.keep_open || fields.keep) throw Error('Enter a title for the new task.')
        if (storage && state.list) {
          // Only enqueue a create after a failed read, never after an ambiguous POST.
          try {
            await ops.tasks({ profile: q.profile })
          } catch (e) {
            check()
            if (!disconnected(e)) throw e
            return enqueue({ key: randomUUID(), id: 'local:' + randomUUID(), fields, timezone: q.timezone })
          }
        }
        check()
        if (!writable()) throw Error('This gateway is read-only.')
        return ops.taskCreate(q)
      }),
    taskUpdate: (q: TaskOps['taskUpdate'][0]) =>
      serialize(async (check) => {
        const base = state.list?.tasks.find((t) => t.id === q.id && t.rev === q.rev)
        if (state.pending.some((p) => p.id === q.id)) throw Error('Sync or review the pending edit first.')
        if (!writable()) throw Error('This gateway is read-only.')
        try {
          return await ops.taskUpdate(q)
        } catch (e) {
          check()
          const fields = serializeTaskFields(q.fields)
          if (q.exactRevision || !base || fields.keep_open || fields.keep || !writable()) throw e
          if (disconnected(e) && file)
            return enqueue({ key: randomUUID(), id: q.id, base, fields, timezone: q.timezone })
          if (!(e instanceof Error && e.message.includes('changed in HQ'))) throw e
          const current = (await ops.tasks({ profile: q.profile })).tasks.find((t) => t.id === q.id)
          check()
          const merged = current && mergeTask(base, current, fields)
          if (!current || !merged || current.rev === base.rev || !writable()) throw Error(conflict)
          return Object.keys(merged).length
            ? ops.taskUpdate({ ...q, rev: current.rev, fields: merged })
            : current
        }
      }),
  }
}
