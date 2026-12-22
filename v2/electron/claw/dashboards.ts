import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { millis, record } from '../../src/shared/identity'
import type { ClawField } from '../../src/shared/clawTools'
import {
  at,
  date,
  integer,
  label,
  longField,
  numberField,
  parts,
  pick,
  rows,
  strings,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { row, screen, type Page } from './page'
import { agentOf, isConversation, keyOf, openChat, sessionTitle } from './sessions'
import { matches, readable, sameWidget, widgetView, type BoardRef } from './widget'
import { progress } from './progress'
import { report } from './report'
import { openLink } from './wizard'
const read = 'board.get'
const update = 'board.update'
const grant = 'board.widget.grant'
const put = 'board.widget.put'
const pos = (a: Data, b: Data) => (Number(a.position) || 0) - (Number(b.position) || 0)
const scope = (session: Data, p: Page) => ({
  sessionKey: keyOf(session),
  agentId: agentOf(session) || p.profile,
})
const tabTitle = (tab: Data) => label(tab, 'title', 'tabId')
const widgetTitle = (widget: Data) => label(widget, 'title', 'name')
const blocks = (widget: Data) => (readable(widget) ? rows(at(widget, 'props', 'blocks')) : [])
async function snapshot(p: Page, ref: BoardRef) {
  const data = await p.call(read, ref)
  if (!matches(ref, data) || !Array.isArray(data.widgets))
    throw Error('OpenClaw did not return this dashboard. Refresh and try again.')
  const tabs = rows(data.tabs)
    .filter((d) => text(d.tabId))
    .sort(pos)
  const widgets = rows(data.widgets)
    .filter((d) => text(d.name))
    .sort(pos)
  return { ref, revision: data.revision, tabs, widgets }
}
type Board = Awaited<ReturnType<typeof snapshot>>
async function verify(p: Page, b: Board) {
  const current = await snapshot(p, b.ref)
  if (
    current.revision !== b.revision ||
    !isDeepStrictEqual(b.tabs, current.tabs) ||
    current.widgets.length !== b.widgets.length ||
    current.widgets.some(
      (d, i) =>
        !sameWidget(d, b.widgets[i]) ||
        ['tabId', 'sizeW', 'sizeH', 'position'].some((k) => d[k] !== b.widgets[i][k]),
    )
  )
    throw Error('The dashboard changed. Refresh and check your edit.')
  return current
}
export function tabId(title: string, used: Set<string>) {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 34)
      .replace(/^-+|-+$/g, '') || 'tab-' + randomUUID().slice(0, 6)
  if (!used.has(base)) return base
  for (let i = 2; i < 10000; i++) if (!used.has(base + '-' + i)) return base + '-' + i
  throw Error('Choose another tab title.')
}
function change(
  p: Page,
  b: Board,
  name: string,
  reason: string,
  fields: ClawField[],
  build: (v: Values) => Data,
  danger = false,
) {
  const validate = (v: Values) => {
    build(v)
  }
  return p.edit(
    name,
    update,
    fields,
    parts(reason, b.ref.sessionKey),
    async (v) => {
      await verify(p, b)
      const result = await p.call(update, { ...b.ref, ops: [build(v)] }, 'write')
      if (!matches(b.ref, result)) throw Error('Reopen this session to check the change.')
      return 'Dashboard updated.'
    },
    { grant: 'write', danger, validate },
  )
}
function addWidget(p: Page, b: Board, tab: string) {
  const name = (value: string) => {
    const id = value
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .slice(0, 64)
      .replace(/^[._-]+|[._-]+$/g, '')
    if (!id || b.widgets.some((w) => w.name === id)) throw Error('Choose a unique widget name.')
    return id
  }
  return p.edit(
    'Add HTML widget',
    put,
    [
      textField('name', 'Name'),
      textField('title', 'Title', '', true),
      longField('html', 'HTML', '', false, 'Only add code that you trust.', 128000),
    ],
    'Add an interactive HTML widget to ' +
      b.ref.sessionKey +
      '. It will be visible to people using this dashboard.',
    async (v) => {
      await verify(p, b)
      await p.call(
        put,
        {
          ...b.ref,
          name: name(v.name),
          content: { kind: 'html', html: v.html.trim() },
          ...(v.title ? { title: v.title.slice(0, 80) } : {}),
          ...(tab ? { placement: { tabId: tab } } : {}),
        },
        'write',
      )
      return 'Widget added.'
    },
    {
      grant: 'write',
      sensitive: true,
      validate: (v) => {
        name(v.name)
      },
      summarize: (v) => [['Widget ID', name(v.name)]],
    },
  )
}
function permissions(p: Page, b: Board, w: Data) {
  const name = text(w.name),
    instanceId = text(w.instanceId),
    revision = Number(w.revision)
  const declared = record(w.declared)
  const details = parts(
    ...strings(w.declaredSummary),
    ...strings(declared.tools),
    ...strings(declared.netOrigins),
  )
  const valid = instanceId && Number.isSafeInteger(revision) && revision >= 1
  const decide = (allow: boolean) =>
    valid
      ? p.edit(
          allow ? 'Grant access' : 'Reject access',
          grant,
          [],
          parts(
            allow ? 'Grant the requested widget capabilities' : 'Reject the requested widget capabilities',
            b.ref.sessionKey,
            name,
            details,
          ),
          async () => {
            await verify(p, b)
            await p.call(
              grant,
              { ...b.ref, name, instanceId, revision, decision: allow ? 'granted' : 'rejected' },
              'approvals',
            )
            return allow ? 'Access granted.' : 'Access rejected.'
          },
          { grant: 'approvals', sensitive: allow },
        )
      : undefined
  return row(
    widgetTitle(w),
    parts(
      w.grantState,
      details,
      !valid ? 'Missing widget revision or instance ID. Refresh before deciding.' : '',
    ),
    w.grantState === 'pending' && decide(true),
    w.grantState === 'pending' && decide(false),
  )
}
function widget(p: Page, b: Board, w: Data) {
  const name = text(w.name)
  const title = widgetTitle(w)
  const ref = b.ref
  const props = readable(w) ? record(w.props) : {}
  const tab = text(w.tabId) || text(b.tabs[0]?.tabId)
  const choices = b.tabs
    .filter((t) => t.tabId !== tab)
    .map((d): [string, string] => [text(d.tabId), tabTitle(d)])
  const other = text(props.sessionKey)
  const linked = !!other && !matches(ref, props)
  const progressRef = linked ? { sessionKey: other, agentId: agentOf({ key: other }) || ref.agentId } : ref
  const canView = readable(w) && !!w.frameUrl && !!w.viewTicket && !!p.host.widget
  const list = blocks(w)
  return [
    !readable(w) && permissions(p, b, w),
    readable(w) &&
      row(
        title,
        parts(
          w.kindLabel ?? w.pluginKind ?? w.contentKind,
          w.grantState,
          text(w.sizeW ?? 6) + ' × ' + text(w.sizeH ?? 4),
        ),
        w.pluginKind === 'session:progress' &&
          p.can('progressCard.get') &&
          p.link(linked ? 'Linked progress' : 'View progress', progress(progressRef, linked)),
        w.pluginKind === 'session:website' &&
          !!props.url &&
          openLink(p, text(props.url), read, 'write', 'Open website'),
        canView &&
          p.edit(
            'Open widget',
            read,
            [],
            'Open ' +
              title +
              ' in an isolated window. The widget can request its approved capabilities and record state.',
            async () => {
              const current = await verify(p, b)
              const matches = current.widgets.filter(
                (d) => d.name === name && isDeepStrictEqual(d.instanceId, w.instanceId),
              )
              const entry = matches.length === 1 ? matches[0] : undefined
              if (!entry || !sameWidget(w, entry) || !readable(entry))
                throw Error('This widget changed. Reopen the dashboard.')
              await p.host.widget!(widgetView(p, ref, entry))
              return 'Widget opened.'
            },
            { grant: 'write' },
          ),
        !!list.length &&
          p.link(
            'Read report',
            screen(title, (page) => {
              const latest = async () => {
                const current = await snapshot(page, ref)
                const matches = current.widgets.filter(
                  (d) => d.name === name && isDeepStrictEqual(d.instanceId, w.instanceId),
                )
                const entry = matches.length === 1 ? matches[0] : undefined
                if (!entry || !sameWidget(w, entry) || !readable(entry))
                  throw Error('This widget changed. Reopen the dashboard.')
                for (const block of blocks(entry)) page.group(text(block.title) || title, report(page, block))
              }
              return latest()
            }),
          ),
      ),
    p.can(update, 'write') &&
      row(
        'Widget layout',
        title,
        !!choices.length &&
          change(p, b, 'Move widget', 'Move ' + title, [pick('target', 'Destination tab', choices)], (v) => ({
            kind: 'widget_move',
            name,
            tabId: v.target,
          })),
        change(
          p,
          b,
          'Resize widget',
          'Resize ' + title,
          [numberField('width', 'Width', w.sizeW ?? 6), numberField('height', 'Height', w.sizeH ?? 4)],
          (v) => ({
            kind: 'widget_resize',
            name,
            sizeW: integer(v.width, 1, 12),
            sizeH: integer(v.height, 1, 20),
          }),
        ),
        change(
          p,
          b,
          'Remove widget',
          'Remove ' + title + ' from this dashboard.',
          [],
          () => ({ kind: 'widget_remove', name }),
          true,
        ),
      ),
  ]
}

function board(session: Data, chosen = '') {
  return screen(sessionTitle(session), async (p) => {
    const ref = scope(session, p)
    const b = await snapshot(p, ref)
    const used = new Set(b.tabs.map((t) => text(t.tabId)))
    const tabFor = (w: Data) => (used.has(text(w.tabId)) ? text(w.tabId) : text(b.tabs[0]?.tabId))
    const current =
      b.tabs.find((t) => t.tabId === chosen) ||
      b.tabs.find((t) => b.widgets.some((w) => tabFor(w) === t.tabId)) ||
      b.tabs[0]
    const tab = text(current?.tabId)
    p.group('Dashboard', [
      row(
        sessionTitle(session),
        parts(ref.agentId, ref.sessionKey, b.revision !== undefined ? 'Revision ' + text(b.revision) : ''),
        openChat(p, session),
        p.can('progressCard.get') && p.link('Task progress', progress(ref)),
        change(p, b, 'New tab', 'Create a dashboard tab', [textField('title', 'Tab title')], (v) => ({
          kind: 'tab_create',
          tabId: tabId(v.title, used),
          title: v.title.slice(0, 80),
        })),
      ),
    ])
    p.group(
      'Tabs',
      b.tabs.map((t) =>
        t === current
          ? row(
              tabTitle(t),
              'Selected',
              change(
                p,
                b,
                'Rename tab',
                'Rename ' + tabTitle(t),
                [textField('title', 'Title', tabTitle(t))],
                (v) => ({ kind: 'tab_update', tabId: tab, title: v.title.slice(0, 80) }),
              ),
              change(
                p,
                b,
                'Delete tab',
                'Delete ' + tabTitle(t) + ' and its layout.',
                [],
                () => ({ kind: 'tab_delete', tabId: tab }),
                true,
              ),
            )
          : row(tabTitle(t), '', p.link('Show tab', board(session, text(t.tabId)))),
      ),
    )
    const items = b.widgets.filter((w) => tabFor(w) === tab)
    const add = addWidget(p, b, tab)
    if (add || !items.length)
      p.group(current ? tabTitle(current) : 'Widgets', [
        row(
          items.length ? 'Widgets' : 'No widgets yet',
          items.length ? text(items.length) + ' on this tab' : '',
          add,
        ),
      ])
    for (const w of items) p.group(widgetTitle(w), widget(p, b, w))
    p.refreshAfter = 15000
  })
}
function author(s: Data) {
  const person = s.createdActor ?? at(s, 'owner', 'actor')
  return label(record(person), 'label', 'id') || text(person) || agentOf(s)
}
function updated(d: Data) {
  return millis(d.updatedAt ?? d.lastActivityAt)
}
function preview(b: Board) {
  const visible = b.widgets.filter(readable)
  const first = visible.find((w) => blocks(w).length) || visible[0]
  const block = first && blocks(first)[0]
  const metrics =
    block &&
    rows(block.items)
      .slice(0, 2)
      .map((it) => parts(it.label, it.value))
  return parts(
    b.tabs.length + (b.tabs.length === 1 ? ' tab' : ' tabs'),
    b.widgets.length + (b.widgets.length === 1 ? ' widget' : ' widgets'),
    first?.title,
    block?.text,
    ...(metrics || []),
  ).slice(0, 400)
}
async function gallery(
  p: Page,
  offset = 0,
  v: Values = { query: '', sort: 'recent', author: '', all: 'false' },
) {
  const result = await p.call('sessions.list', {
    hasBoard: true,
    archived: 'all',
    rowMode: 'compact',
    includeDerivedTitles: true,
    includeLastMessage: true,
    limit: 50,
    ...(offset ? { offset } : {}),
  })
  const raw = rows(result.sessions)
  const available = raw.filter((s) => keyOf(s) && s.hasBoard !== false)
  const seen = new Set<string>()
  const list = available
    .filter((s) => {
      if ((v.all !== 'true' && !isConversation(s)) || seen.has(keyOf(s))) return false
      seen.add(keyOf(s))
      return (
        (!v.author || author(s) === v.author) &&
        parts(sessionTitle(s), author(s), agentOf(s), s.lastMessagePreview)
          .toLowerCase()
          .includes(v.query.toLowerCase())
      )
    })
    .sort((a, b) =>
      v.sort === 'name' ? sessionTitle(a).localeCompare(sessionTitle(b)) : updated(b) - updated(a),
    )
  const authors = [...new Set([...available.map(author), v.author].filter(Boolean))]
  p.group('Dashboard gallery', [
    row(
      'Filter dashboards',
      parts(v.query, v.author, v.sort === 'name' ? 'By name' : 'Most recent first'),
      p.link(
        'Filter dashboards',
        (input) =>
          screen('Dashboards', (page) =>
            gallery(page, offset, { ...input, author: input.author === '*' ? '' : input.author }),
          ),
        [
          textField('query', 'Find on this page', v.query, true),
          pick('author', 'Author', [['*', 'Anyone'], ...authors], v.author),
          pick(
            'sort',
            'Sort by',
            [
              ['recent', 'Most recent'],
              ['name', 'Name'],
            ],
            v.sort,
          ),
          toggle('all', 'Include scheduled and background runs', v.all === 'true'),
        ],
      ),
    ),
  ])
  // Only request a few previews. The full board loads when selected, using a fresh ticket.
  const previews = await Promise.all(
    list.slice(0, 4).map((s) =>
      snapshot(p, scope(s, p))
        .then(preview)
        .catch(() => ''),
    ),
  )
  p.group(
    'Dashboards',
    list.length
      ? list.map((s, i) => {
          const archived = s.archived || s.isArchived || s.archivedAt || s.status === 'archived'
          return row(
            sessionTitle(s),
            parts(
              author(s),
              date(updated(s)),
              archived ? 'Archived' : s.status,
              previews[i] || s.lastMessagePreview,
            ),
            p.link('Open dashboard', board(s)),
          )
        })
      : [row('No matching dashboards')],
  )
  const next = Number(result.nextOffset ?? offset + raw.length)
  if ((result.hasMore ?? next < Number(result.total)) && Number.isSafeInteger(next) && next > offset)
    p.group('More', [
      row(
        'Next dashboards',
        '',
        p.link(
          'Next dashboards',
          screen('Dashboards', (page) => gallery(page, next, v)),
        ),
      ),
    ])
}
export async function dashboards(p: Page) {
  if (p.can('sessions.list') && p.can(read)) await gallery(p)
}
