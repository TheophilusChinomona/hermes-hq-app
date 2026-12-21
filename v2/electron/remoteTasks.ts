import { record, string } from '../src/shared/identity'
import { taskCalendar } from '../src/shared/taskSchedule'
import { customRepeat, validPageId, normalizePage, repeatRules, taskPreferences } from '../src/shared/taskActions'
import { normalizeTask, normalizeTaskList, serializeTaskFields, type TaskList, type TaskOps } from '../src/shared/tasks'
import { GatewayHttpError, type GatewayBytes, type GatewayHttp } from './gatewayHttp'
import type { Profiles } from './profiles'
import type { StoreChatLink } from './taskChat'
import { taskChange as validateTaskChange } from './taskChanges'
import type { StoreDocument, StoreDocumentResponse } from './taskDocuments'

const base = '/api/plugins/hermes-hq-push'
const seg = (id: string) => encodeURIComponent(id)

function translateTaskError(error: unknown): never {
  if (error instanceof GatewayHttpError) {
    if (error.status === 409) throw Error('This task or goal changed in HQ. Refresh and review it before saving.')
    if (error.status === 404) throw Error('This task or goal is no longer available. Refresh the list.')
  }
  throw error
}

export function remoteTasks(
  http: GatewayHttp,
  profiles: Pick<Profiles, 'known'>,
  owner: (profile: string) => string | undefined,
  bytes?: GatewayBytes,
) {
  let queue: Promise<unknown> = Promise.resolve()
  const serialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const work = queue.catch(() => {}).then(fn)
    queue = work
    return work
  }

  function ensureOwner(profile: string) {
    if (!profiles.known(profile)) throw Error('Choose an existing Bot.')
    const id = owner('default') ?? owner(profile)
    if (!id) throw Error('Reconnect to this gateway before opening Tasks.')
    return id
  }

  async function request(
    profile: string,
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
    body?: unknown,
    timeout?: number,
  ) {
    const identity = ensureOwner(profile)
    const check = () => {
      if ((owner('default') ?? owner(profile)) !== identity)
        throw Error('The connection changed. Refresh Tasks and try again.')
    }
    try {
      const answer = await http({
        profile: 'default',
        path: base + path,
        method,
        body,
        timeout,
        includeDefaultProfile: true,
        current: () => (owner('default') ?? owner(profile)) === identity,
      })
      check()
      return answer
    } catch (error) {
      translateTaskError(error)
    }
  }

  function validatedFields(input: unknown) {
    const fields = serializeTaskFields(input)
    if (fields.bot && !profiles.known(fields.bot)) throw Error('Choose an existing Bot.')
    return fields
  }

  // Read provenance from HQ, never from the renderer. A schedule edit
  // carries the named calendar with the exact revision it will produce.
  async function schedule(profile: string, fields: ReturnType<typeof validatedFields>, timezone?: string,
                          ref?: { id: string; rev: number }, snapshot?: Record<string, unknown>) {
    if (!('due' in fields || 'repeat' in fields || fields.who === 'bot')) return {}
    const custom = fields.repeat && customRepeat.test(fields.repeat)
    if (!custom && !timezone) return {}
    const raw = snapshot ?? (ref || custom ? await request(profile, '/tasks') : {})
    if (custom && raw.custom_repeat !== true) throw Error('Update HQ to use this repeat interval.')
    const task = ref && Array.isArray(raw.tasks) ? raw.tasks.map(record).find(t => t.id === ref.id) : undefined
    if (ref && (!task || task.rev !== ref.rev)) throw Error('This task changed in HQ. Refresh and review it before saving.')
    const source = task ? { ...record(task.source) } : { kind:'app' } as Record<string,unknown>
    const prior = record(source.hq_recurrence)
    delete source.hq_recurrence
    const due = 'due' in fields ? fields.due : string(task?.due)
    const repeat = 'repeat' in fields ? fields.repeat : string(task?.repeat)
    if (repeat && due?.includes('T') && (fields.who ?? task?.who) !== 'bot') {
      for (const zone of ('due' in fields ? [timezone, prior.zone] : [prior.zone, timezone])) {
        if (typeof zone !== 'string' || !zone || zone.length > 100) continue
        try {
          const calendar = taskCalendar('en-US', zone)
          if (calendar.day(due) + 'T' + calendar.time(due) !== due.slice(0,16)) continue
          source.hq_recurrence = { due, repeat, zone: calendar.timezone, rev: (ref?.rev ?? 0) + 1 }
          break
        } catch { /* An unverified offset cannot establish a named calendar. */ }
      }
    }
    return source.hq_recurrence || Object.keys(prior).length ? { source } : {}
  }

  async function loadList(profile: string, warning?: string): Promise<TaskList> {
    const raw = await request(profile, '/tasks')
    const data: Record<string, unknown> = {
      ...raw,
      repeats: Array.isArray(raw.repeats) ? raw.repeats : [...repeatRules],
    }
    if (raw.ideas && !Array.isArray(raw.suggestions)) {
      try {
        const ideasPage = await request(profile, '/tasks/ideas')
        data.available_sources = ideasPage.available_sources
        if (Array.isArray(ideasPage.ideas)) data.suggestions = ideasPage.ideas
      } catch {
        data.warning = warning || 'Couldn’t load suggestions. Refresh Tasks to try again.'
      }
    }
    if (warning && !data.warning) data.warning = warning
    return normalizeTaskList(data)
  }

  async function reconcilePrep(profile: string, bots: (string | null | undefined)[]) {
    const unique = [...new Set(bots.filter((b): b is string => !!b && profiles.known(b)))]
    for (const bot of unique) {
      await request(profile, `/tasks/prep-job/${seg(bot)}`, 'POST', {}, 30_000).catch(() => {})
    }
  }

  const ops: { [K in keyof TaskOps]: (q: TaskOps[K][0]) => Promise<TaskOps[K][1]> } = {
    tasks: ({ profile }) => loadList(profile),

    taskReminders: async ({ profile, previews }) => {
      const list = await loadList(profile)
      if (list.enabled === false) return []
      return list.tasks
        .filter((t) => t.due && t.who !== 'bot' && t.status !== 'done')
        .sort((a, b) => (a.due ?? '').localeCompare(b.due ?? ''))
        .map((t) => ({ id: t.id, title: previews ? t.title : '', due: t.due, alert: t.alert }))
    },

    taskPage: async ({ profile, id }) => {
      if (!validPageId(id)) throw Error('Select a task or goal.')
      const list = await loadList(profile)
      if (id.startsWith('goal:')) {
        const goal = list.goals?.find(g => g.id === id.slice(5))
        if (!goal || list.settings?.goals === false) throw Error('This goal is no longer available.')
        const page = normalizePage({ summary: goal.stands, next: goal.next })
        if (bytes) {
          const identity = ensureOwner(profile)
          const current = () => ensureOwner(profile) === identity
          const html = await bytes({ profile: 'default', includeDefaultProfile: true, current,
            path: base + '/goals/' + seg(goal.id) + '/page', query: { names: '{}' } }, 2 * 1024 * 1024)
          if (!current()) throw Error('The connection changed. Reopen this goal.')
          return { ...page, html: html.toString('utf8') }
        }
        return page
      }
      const task = list.tasks.find((t) => t.id === id)
      if (!task) throw Error('This task is no longer available.')
      return normalizePage(task.page ?? {})
    },

    taskListCreate: ({ profile, rev, name }) =>
      serialized(async () => {
        const clean = typeof name === 'string' ? name.trim() : ''
        if (!clean || clean.length > 60) throw Error('Enter a list name up to 60 characters.')
        if (!Number.isSafeInteger(rev) || rev < 0) throw Error('Refresh Tasks before adding a list.')
        const list = await loadList(profile)
        if (list.rev !== rev) throw Error('Tasks changed in HQ. Refresh before changing a list.')
        const existing = list.sections ?? []
        if (existing.some((s) => s.name.toLowerCase() === clean.toLowerCase()))
          throw Error('Choose a different list name.')
        const next = [...existing.map(({ checked_at, ...section }) => section), { id: '', name: clean }]
        const answer = await request(profile, '/tasks/sections', 'PUT', { sections: next })
        const rows = Array.isArray(answer.sections) ? answer.sections.map(record) : []
        const created = rows.find((s) => string(s.name).toLowerCase() === clean.toLowerCase())
        if (!created || !string(created.id)) throw Error('Refresh Tasks to confirm the new list.')
        return { id: string(created.id), name: string(created.name) }
      }),

    taskCreate: ({ profile, fields, timezone }) =>
      serialized(async () => {
        const clean = validatedFields(fields)
        if (!clean.title || clean.status || clean.keep_open)
          throw Error('Enter a title for the new task.')
        if (clean.who === 'me' && clean.steps)
          clean.steps = clean.steps.map((s) => ({ ...s, who: 'me' as const }))
        const created = await request(profile, '/tasks', 'POST', { ...clean, source: { kind: 'app' }, ...await schedule(profile,clean,timezone) })
        return normalizeTask(created)
      }),

    taskUpdate: ({ profile, id, rev, fields, timezone }) =>
      serialized(async () => {
        if (typeof id !== 'string' || !id || id.length > 128 || !Number.isSafeInteger(rev) || rev < 0)
          throw Error('Refresh the task before making changes.')
        const clean = validatedFields(fields)
        const anchor = await schedule(profile,clean,timezone,{id,rev})
        const updated = normalizeTask(await request(profile, `/tasks/${seg(id)}`, 'PATCH', { rev, ...clean, ...anchor }))
        if ('due' in clean || 'status' in clean || 'who' in clean || 'bot' in clean)
          await reconcilePrep(profile, [clean.bot, updated.bot])
        return updated
      }),

    taskChange: ({ profile, change: raw, timezone }) =>
      serialized(async () => {
        const change = validateTaskChange(raw, (bot) => profiles.known(bot))
        if (change.kind === 'preferences') {
          const current = taskPreferences(await request(profile, '/tasks/settings'))
          for (const key of Object.keys(change.fields) as (keyof typeof change.fields)[]) {
            if (JSON.stringify(current[key]) !== JSON.stringify(change.before[key]))
              throw Error('Settings changed in HQ. Refresh and review them before saving.')
          }
          await request(profile, '/tasks/settings', 'PUT', change.fields)
          return loadList(profile)
        }
        if (change.kind === 'goal') {
          if (change.task) {
            await request(profile, `/goals/${seg(change.task.id)}`, 'PATCH', {
              rev: change.task.rev,
              ...change.fields,
            })
          } else {
            await request(profile, '/goals', 'POST', change.fields)
          }
          return loadList(profile)
        }
        if (change.kind === 'section') {
          const list = await loadList(profile)
          if (list.rev !== change.rev) throw Error('Tasks changed in HQ. Refresh before changing a list.')
          const sections = [...(list.sections ?? [])]
          const index = sections.findIndex((s) => s.id === change.section.id)
          if (index < 0) throw Error('This list no longer exists.')
          if (change.remove) sections.splice(index, 1)
          else {
            if (sections.some((s, i) => i !== index && s.name.toLowerCase() === change.section.name.toLowerCase()))
              throw Error('Choose a different list name.')
            sections[index] = { ...sections[index], ...change.section }
          }
          await request(profile, '/tasks/sections', 'PUT', { sections: sections.map(({ checked_at, ...section }) => section) })
          return loadList(profile)
        }
        if (change.kind === 'delete' || change.kind === 'batch') {
          const snapshot = await request(profile, '/tasks')
          const list = normalizeTaskList(snapshot)
          const byId = new Map(list.tasks.map((t) => [t.id, t]))
          for (const item of change.items) {
            const task = byId.get(item.id)
            if (!task || task.rev !== item.rev)
              throw Error('A task changed in HQ. Refresh Tasks and review the selection.')
          }
          const touched: (string | null | undefined)[] = []
          if (change.kind === 'delete') {
            for (const item of change.items) {
              const task = byId.get(item.id)!
              await request(profile, `/tasks/${seg(item.id)}`, 'DELETE')
              if (task.prep) touched.push(task.bot)
            }
          } else {
            for (const item of change.items) {
              const task = byId.get(item.id)!
              const anchor = await schedule(profile,item.fields,timezone,item,snapshot)
              await request(profile, `/tasks/${seg(item.id)}`, 'PATCH', { rev: item.rev, ...item.fields, ...anchor })
              if (task.prep) touched.push(task.bot)
            }
          }
          await reconcilePrep(profile, touched)
          return loadList(profile)
        }
        if (change.kind === 'promote') {
          const list = await loadList(profile)
          const task = list.tasks.find((t) => t.id === change.task.id)
          if (!task || task.rev !== change.task.rev)
            throw Error('A task changed in HQ. Refresh Tasks and review the selection.')
          const step = task.steps?.find((s) => s.id === change.step && !s.done)
          if (!step) throw Error('Select an open step.')
          const created: Record<string, unknown> = {
            title: step.title,
            section: task.section ?? null,
            goal: task.goal ?? null,
            milestone: task.milestone ?? null,
            source: { kind: 'app' },
          }
          if (step.who === 'bot') {
            if (!task.bot) throw Error('Choose a Bot before promoting its step.')
            created.who = 'bot'
            created.bot = task.bot
          }
          await request(profile, '/tasks', 'POST', created)
          await request(profile, `/tasks/${seg(task.id)}`, 'PATCH', {
            rev: task.rev,
            steps: (task.steps ?? []).filter((s) => s.id !== step.id),
          })
          return loadList(profile)
        }
        if (change.kind === 'prepare') {
          const list = await loadList(profile)
          const task = list.tasks.find((t) => t.id === change.task.id)
          if (!task || task.rev !== change.task.rev || !task.bot || task.who === 'me' || task.status === 'done')
            throw Error('Choose an open task with a Bot.')
          await request(profile, `/tasks/${seg(task.id)}`, 'PATCH', { rev: task.rev, prep: change.enabled })
          await reconcilePrep(profile, [task.bot])
          return loadList(profile)
        }
        if (change.kind === 'idea') {
          if (change.action === 'dismiss') {
            await request(profile, `/tasks/ideas/${seg(change.id)}/dismiss`, 'POST', {})
            return loadList(profile)
          }
          const result = await request(profile, `/tasks/ideas/${seg(change.id)}/add`, 'POST', {
            start: change.action === 'start',
          })
          return loadList(profile, result.already ? 'This task was already open. No duplicate was added.' : undefined)
        }
        if (change.kind === 'offer') {
          const { id, kind, ...answer } = change
          await request(profile, `/tasks/offers/${seg(id)}`, 'POST', answer)
          return loadList(profile)
        }
        throw Error('Unsupported task operation.')
      }),
  }

  const chatLink = (req: StoreChatLink) =>
    serialized(async () => {
      const updated = await request(req.profile, `/tasks/${seg(req.id)}`, 'PATCH', {
        rev: req.rev,
        chat: { profile: req.bot, session_id: req.session_id },
      })
      return normalizeTask(updated)
    })

  const documentStore = (req: StoreDocument): Promise<StoreDocumentResponse> =>
    serialized(async () => {
      const list = await loadList(req.profile)
      const task = list.tasks.find((t) => t.id === req.id)
      if (!task || task.rev !== req.rev || (req.action !== 'preview' && task.status === 'done'))
        throw Error('This task changed in HQ. Refresh and review it first.')
      if (req.action === 'preview') {
        const entry = task.made?.find((m) => m.id === req.item)
        if (!entry || entry.kind !== 'file') throw Error('Select a file on this task.')
        return { remote: true }
      }
      if (req.action === 'detach') {
        await request(req.profile, `/tasks/${seg(req.id)}/made/${seg(req.item)}`, 'DELETE')
      } else if (req.action === 'link') {
        await request(req.profile, `/tasks/${seg(req.id)}/attach`, 'POST', {
          kind: 'link',
          url: req.url,
          title: req.title,
        })
      } else if (req.action === 'file') {
        await request(
          req.profile,
          `/tasks/${seg(req.id)}/attach`,
          'POST',
          { kind: 'file', name: req.name, data: req.data },
          120_000,
        )
      }
      return { list: await loadList(req.profile) }
    })

  return { ops, chatLink, documentStore }
}
