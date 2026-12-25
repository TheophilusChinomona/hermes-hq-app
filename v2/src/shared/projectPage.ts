import { stageOf, stageRank, stages, stageTitle, type Stage, type StageChat } from './codingPipeline'

// Saved per project and shared with iPhone, so these values must stay as they are.
export const projectSorts = [
  ['needs-me-first', 'Needs Me First'],
  ['newest', 'Newest'],
  ['by-status', 'By Status'],
] as const
export type ProjectSort = (typeof projectSorts)[number][0]
export const projectSort = (value: unknown): ProjectSort =>
  projectSorts.find(([id]) => id === value)?.[0] ?? 'needs-me-first'

export const activityFilters = [
  ['needs', 'Needs You'],
  ['ready', 'New'],
  ['working', 'Working'],
] as const
export type Activity = (typeof activityFilters)[number][0]
export type ProjectFilter = { activity: Activity } | { stage: Stage }

export type ProjectChat = StageChat & {
  id: string
  // Quiet, and archived or moved to Done by the project's rule.
  completed: boolean
  time: number
  started: number
  tokens: number
  cost: number
}

// One state per chat. A question comes first, even while the Bot works.
export function activityOf(chat: Pick<StageChat, 'waiting' | 'unread' | 'busy'>): Activity | undefined {
  return chat.waiting ? 'needs' : chat.unread ? 'ready' : chat.busy ? 'working' : undefined
}

function listOrder(sortBy: unknown) {
  const state = (chat: ProjectChat) => (chat.waiting ? 0 : chat.busy ? 1 : chat.unread ? 2 : 4)
  const first: Record<string, (a: ProjectChat, b: ProjectChat) => number> = {
    created: (a, b) => b.started - a.started,
    status: (a, b) => state(a) - state(b),
    tokens: (a, b) => b.tokens - a.tokens,
    cost: (a, b) => b.cost - a.cost,
  }
  // A project page has no hand-made order. It uses the most recent instead.
  const lead = typeof sortBy === 'string' && Object.hasOwn(first, sortBy) ? first[sortBy] : undefined
  return (a: ProjectChat, b: ProjectChat) =>
    lead?.(a, b) || b.time - a.time || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export type ProjectSection<T> = { id: string; title: string; entries: T[] }

export function projectPage<T extends ProjectChat>(
  entries: T[],
  {
    sort,
    sortBy,
    coding,
    filter,
    held,
  }: {
    sort: ProjectSort
    // The Sessions list's own order, used inside each section.
    sortBy?: unknown
    coding: boolean
    filter?: ProjectFilter
    // Chats read since this page was opened. They keep their place until it is left.
    held: ReadonlySet<string>
  },
) {
  const order = listOrder(sortBy)
  const open = entries.filter((chat) => !chat.completed)
  const activity: Record<Activity, number> = { needs: 0, ready: 0, working: 0 }
  for (const chat of open) {
    const state = activityOf(chat)
    if (state) activity[state]++
  }
  const byStage: Record<Stage, number> = { ready: 0, needsYou: 0, inFlight: 0, shipped: 0 }
  if (coding) for (const chat of entries) byStage[stageOf(chat, chat.completed)]++
  const counts = { activity, stages: byStage, open: open.length }

  // A filter from the other kind of page is ignored rather than hiding every chat.
  const stage = coding && filter && 'stage' in filter ? filter.stage : undefined
  const only = !coding && filter && 'activity' in filter ? filter.activity : undefined
  const place = (chat: T) => activityOf(chat) ?? (held.has(chat.id) ? 'ready' : undefined)
  const inStage = (chat: T) => !stage || stageOf(chat, chat.completed) === stage

  if (coding && sort !== 'newest') {
    const sections = stages.flatMap((id): ProjectSection<T>[] => {
      if (stage && stage !== id) return []
      const rows = entries.filter((chat) => stageOf(chat, chat.completed) === id).sort(order)
      return rows.length
        ? [{ id, title: stageTitle[id], entries: rows.sort((a, b) => stageRank(a, id) - stageRank(b, id)) }]
        : []
    })
    return { counts, sections }
  }

  const rank = (chat: T) => ['needs', 'ready', 'working', undefined].indexOf(place(chat))
  const shown = open.filter((chat) => inStage(chat) && (!only || place(chat) === only)).sort(order)
  if (sort !== 'newest') shown.sort((a, b) => rank(a) - rank(b))
  const waiting = sort === 'needs-me-first' ? shown.filter((chat) => chat.waiting) : []
  const rest = waiting.length ? shown.filter((chat) => !chat.waiting) : shown
  const loose = rest.filter((chat) => !chat.pinned)
  const at = (state: Activity | undefined) => loose.filter((chat) => place(chat) === state)
  const sections: ProjectSection<T>[] = [
    { id: 'waiting', title: '', entries: waiting },
    { id: 'pinned', title: 'Pinned', entries: rest.filter((chat) => chat.pinned) },
    ...(sort === 'by-status'
      ? [
          { id: 'needs', title: 'Needs You', entries: at('needs') },
          { id: 'new', title: 'New', entries: at('ready') },
          { id: 'working', title: 'Working', entries: at('working') },
          { id: 'earlier', title: 'Earlier', entries: at(undefined) },
        ]
      : [{ id: 'active', title: 'Active', entries: loose }]),
    {
      id: 'done',
      title: 'Done',
      entries: only
        ? []
        : entries.filter((chat) => chat.completed && inStage(chat)).sort((a, b) => b.time - a.time),
    },
  ]
  return { counts, sections: sections.filter((section) => section.entries.length > 0) }
}
