import { uiText } from '../shared/localization'
import { sessionOrderKey } from '../shared/sessionVisibility'
import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, ListFilter } from 'lucide-react'
import { millis, record } from '../shared/identity'
import { stringList, type AdvancedPreferences } from '../shared/sync'
import type { SessionRow } from '../sessionActions'
import { get, pref, toggle, useHQ } from '../store'
import { anchor, Button, Menu, type Action, type MenuPoint } from './ui'

type Entry = {
  bot?: { id: string }
  row: SessionRow
  time: number
  draft: boolean
  attention?: boolean
  waiting?: boolean
  busy?: boolean
  unread?: boolean
}
const statuses = ['Needs you', 'Working', 'Unread', 'Draft', 'Idle']
export function statusOf(c: Entry) {
  return statuses[
    c.attention || c.waiting
      ? 0
      : c.busy || c.row.running
        ? 1
        : c.unread || c.row.unread
          ? 2
          : c.draft
            ? 3
            : 4
  ]
}
export function sessionFolder(r: SessionRow) {
  return r.workspace || r.cwd || 'Home'
}
const recentRows = (p: AdvancedPreferences, flat = false) =>
  !flat && (!p.groupBy || p.groupBy === 'date' || p.groupBy === 'project')
const baseDetails = (p: AdvancedPreferences) => Array.isArray(p.rowDetail) ? stringList(p.rowDetail) : ['updated', 'preview']
export function details(p: AdvancedPreferences, flat = false) {
  const base = baseDetails(p)
  if (!recentRows(p, flat) || typeof p.recentPreview !== 'boolean') return base
  const rest = base.filter(k => k !== 'preview')
  return p.recentPreview ? [...rest, 'preview'] : rest
}
function metric(r: SessionRow, key: string) {
  const data = record(r)
  const n = key === 'tokens' ? (data.total_tokens ?? data.tokens) : (data.cost_usd ?? data.cost)
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}
export function metrics(row: SessionRow, p: AdvancedPreferences) {
  const show = details(p)
  const tokens = metric(row, 'tokens'),
    cost = metric(row, 'cost')
  return [
    show.includes('tokens') && tokens != null && tokens.toLocaleString() + ' tokens',
    show.includes('cost') && cost != null && '$' + cost.toFixed(3),
  ]
    .filter(Boolean)
    .join(' · ')
}
export function sessionOrder(p: AdvancedPreferences, profile = '') {
  const key = (c: Entry) => sessionOrderKey(c.bot?.id ?? profile, c.row.id)
  const manual = new Map(stringList(p.chatOrder, 5000).map((id, i) => [id, i]))
  return (a: Entry, b: Entry) => {
    switch (p.sortBy) {
      case 'created':
        return millis(b.row.started_at) - millis(a.row.started_at) || b.time - a.time
      case 'manual':
        return (manual.get(key(a)) ?? Infinity) - (manual.get(key(b)) ?? Infinity) || b.time - a.time
      case 'status':
        return statuses.indexOf(statusOf(a)) - statuses.indexOf(statusOf(b)) || b.time - a.time
      case 'tokens':
      case 'cost':
        return (metric(b.row, p.sortBy) ?? -1) - (metric(a.row, p.sortBy) ?? -1) || b.time - a.time
      default:
        return b.time - a.time
    }
  }
}
export function saveView(change: AdvancedPreferences) {
  pref({ sessionPrefs: { ...get().prefs.sessionPrefs, ...change } })
}
export function useSessionFilters<T extends Entry>(source: T[], loading = false) {
  const filtersPref = useHQ((s) => s.prefs.sessionFilters)
  const states = useMemo(
    () => stringList(filtersPref?.states).filter((v) => statuses.includes(v)),
    [filtersPref?.states],
  )
  const folders = useMemo(() => stringList(filtersPref?.folders), [filtersPref?.folders])
  const choices = useMemo(
    () => [...new Set([...folders, ...source.map((c) => sessionFolder(c.row))])].sort(),
    [folders, source],
  )
  const filtered = useMemo(() => {
    if (!states.length && !folders.length) return source
    const stateSet = states.length ? new Set(states) : undefined
    const folderSet = folders.length ? new Set(folders) : undefined
    return source.filter(
      (c) =>
        (!stateSet || stateSet.has(statusOf(c))) &&
        (!folderSet || folderSet.has(sessionFolder(c.row))),
    )
  }, [source, states, folders])
  const rows = useMemo(() => source.map((c) => c.row), [source])
  const count = states.length + folders.length
  const filters: Action[] = [
    {
      label: uiText("Status filter"),
      divider: true,
      sub: statuses.map((label) => ({
        label,
        choice: 'checkbox' as const,
        checked: states.includes(label),
        action: () => pref({ sessionFilters: { states: toggle(states, label), folders } }),
      })),
    },
    {
      label: uiText("Folder filter"),
      disabled: loading || !choices.length,
      sub: choices.map((label) => ({
        label,
        choice: 'checkbox' as const,
        checked: folders.includes(label),
        action: () => pref({ sessionFilters: { states, folders: toggle(folders, label) } }),
      })),
    },
    { label: uiText("Clear filters"), disabled: !count, action: () => pref({ sessionFilters: undefined }) },
  ]
  return {
    filtered,
    count,
    control: <SessionView rows={rows} filters={filters} count={count} />,
  }
}
function SessionView({ rows, filters, count }: { rows: SessionRow[]; filters: Action[]; count: number }) {
  const p = useHQ((s) => s.prefs.sessionPrefs)
  const faces = useHQ((s) => s.prefs.sessionFaces !== false)
  const sources = useHQ((s) => s.prefs.sessionSources)
  const flat = useHQ((s) => s.prefs.flatSessions)
  const showProjects=useHQ(s=>!s.prefs.hideSessionProjects&&s.host?.engine!=='openclaw')
  const claw=useHQ(s=>s.host?.engine==='openclaw')
  const includeProjects = useHQ((s) => s.prefs.projectsInRecent !== false)
  const [menu, show] = useState<{ at: MenuPoint; trigger: HTMLElement }>()
  const options = (field: string, choices: string[][], value: unknown) =>
    choices.map(([id, label]) => ({
      label,
      choice: 'radio' as const, checked: value === id,
      action: () => {
        if (field === 'groupBy') pref({ flatSessions: false })
        saveView({ [field]: id })
      },
    }))
  const available = [
    ['tokens', 'Tokens'],
    ['cost', 'Cost'],
  ].filter(
    ([key]) => rows.some((row) => metric(row, key) != null) || p.sortBy === key || details(p).includes(key),
  )
  const items: Action[] = [
    {
      label: uiText("Sort by"),
      sub: options(
        'sortBy',
        [
          ['updated', 'Updated'],
          ['created', 'Created'],
          ['status', 'Status'],
          ...available,
          ['manual', 'Manual'],
        ],
        p.sortBy ?? 'updated',
      ),
    },
    {
      label: uiText("Group by"),
      sub: [
        ...options(
          'groupBy',
          [
            ['date', 'Recent'],
            ['bot', 'Bot'],
            ['project', 'Project folder'],
            ['status', 'Status'],
          ],
          flat ? '' : (p.groupBy ?? 'date'),
        ),
        {
          label: uiText("Flat list"),
          choice: 'radio' as const,
          checked: !!flat,
          action: () => pref({ flatSessions: true }),
        },
      ],
    },
    {
      label: uiText("Row detail"),
      sub: [
        ...[['updated', 'Time'], ['preview', 'Preview'], ...available].map(([key, label]) => ({
          label,
          choice: 'checkbox' as const,
          checked: details(p, flat).includes(key),
          action: () => saveView(key === 'preview' && recentRows(p,flat)
            ? {recentPreview: !details(p, flat).includes('preview')}
            : {rowDetail: toggle(baseDetails(p), key)}),
        })),
        {
          label: uiText("Bot faces"),
          choice: 'checkbox' as const,
          checked: faces,
          action: () => pref({ sessionFaces: !faces }),
        },
      ],
    },
    {
      label: uiText("Include in All chats"),
      divider: true,
      sub: [
        {
          label: uiText("Other apps"),
          choice: 'checkbox' as const,
          checked: sources?.outside !== false,
          action: () => pref({ sessionSources: { ...sources, outside: sources?.outside === false } }),
        },
        {
          label: uiText("Background runs"),
          choice: 'checkbox' as const,
          checked: !!sources?.runs,
          action: () => pref({ sessionSources: { ...sources, runs: !sources?.runs } }),
        },
        {
          label: uiText("Archived chats"),
          choice: 'checkbox' as const,
          checked: !!sources?.archive,
          action: () => pref({ sessionSources: { ...sources, archive: !sources?.archive } }),
        },
      ],
    },
    ...(claw
      ? []
      : [
          {
            label: uiText("Show Projects tab"),
            choice: 'checkbox' as const,
            checked: showProjects,
            action: () => pref({ hideSessionProjects: showProjects }),
          },
          {
            label: uiText("Project chats in Recent"),
            choice: 'checkbox' as const,
            checked: includeProjects,
            action: () => pref({ projectsInRecent: !includeProjects }),
          },
        ]),
    ...filters,
    {
      label: uiText("Reset list settings"),
      divider: true,
      action: () => {
        saveView({ sortBy: 'updated', groupBy: 'date', recentPreview: true, rowDetail: ['updated', 'preview'] })
        pref({
          sessionFaces: true,
          projectsInRecent: true,
          hideSessionProjects: false,
          flatSessions: false,
          sessionFilters: undefined,
          sessionSources: undefined,
        })
      },
    },
  ]
  return (
    <>
      <Button
        plain
        size={16}
        icon={ListFilter}
        label={count ? 'Sort and group chats, ' + count + ' filters' : uiText("Sort and group chats")}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => show(menu ? undefined : { at: anchor(e, false, true), trigger: e.currentTarget })}
      />
      {!!count && <small>{count}</small>}
      {menu && <Menu {...menu} items={items} close={() => show(undefined)} />}
    </>
  )
}

export function orderedGroups<T>(groups: Map<string, T[]>, p: AdvancedPreferences) {
  const field = p.groupBy === 'project' ? 'projectOrder' : p.groupBy === 'bot' ? 'botGroupOrder' : undefined
  const order = field ? stringList(p[field]) : []
  const rank = new Map(order.map((id, i) => [id, i]))
  const sorted = [...groups].sort(([a], [b]) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity))
  const ids = sorted.map(([id]) => id)
  return sorted.map(([id, entries], index) => {
    const move = (offset: number) => {
      if (!field) return
      const next = ids.slice()
      next.splice(index + offset, 0, ...next.splice(index, 1))
      const active = new Set(ids)
      let i = 0
      const restored = order.map((key) => (active.has(key) ? next[i++] : key))
      saveView({ [field]: restored.concat(next.slice(i)) })
    }
    const action =
      field && ids.length > 1 ? (
        <div>
          <Button
            plain
            size={14}
            label={'Move ' + id + ' up'}
            icon={ArrowUp}
            disabled={!index}
            onClick={() => move(-1)}
          />
          <Button
            plain
            size={14}
            label={'Move ' + id + ' down'}
            icon={ArrowDown}
            disabled={index === ids.length - 1}
            onClick={() => move(1)}
          />
        </div>
      ) : undefined
    return { id, entries, action }
  })
}
