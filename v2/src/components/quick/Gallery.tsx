import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Sparkles } from 'lucide-react'
import { isOpenClaw } from '../../shared/availability'
import { favoriteLayouts, layoutCards, type FavoriteLayout } from '../../shared/favoriteLayouts'
import { labelMatches, uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { savedPage } from '../../shared/pageIds'
import {
  actionNames,
  createAction,
  liveKinds,
  resizeAction,
  symbols,
  type QuickAction,
  type QuickKind,
  type QuickSize,
} from '../../shared/quickActions'
import { tileName, type Tile } from '../../shared/tiles'
import type { Bot } from '../../shared/types'
import { get, useHQ } from '../../store'
import { usePluginPages } from '../../pluginPages'
import { TileFace } from '../TilePreview'
import { Button, Dialog, Toggle, useResource } from '../ui'
import { workIcons } from '../WorkSymbols'
import { LimitsCard } from './LimitsCard'
import { LiveCards } from './LiveCards'
import { unavailable } from './launch'
import { pageChoices } from './pages'
import { visibleFavoriteTile } from './targets'

type Goal = { id: string; title: string }
const live: [QuickKind, string, QuickSize][] = [
  ['needs-you', 'Approvals, tasks & failed jobs', 'wide'],
  ['tasks', 'Live checklist with check-off', 'wide'],
  ['proactivity', 'Check-ins, offered tasks & open items', 'wide'],
  ['approvals', 'One-tap Allow / Deny & questions', 'wide'],
  ['inline-ask', 'Ask a bot right on Favorites', 'wide'],
  ['active-runs', 'Live bots & running helpers', 'wide'],
  ['bot-card', 'Status, memo, talk and new chat', 'wide'],
  ['goal', 'Progress, pace & next task', 'wide'],
  ['gateway-status', 'Health, sessions & platforms', 'small'],
  ['usage', 'Tokens, cost & chart', 'small'],
  ['limits', 'Plan allowance & reset', 'small'],
  ['job-card', 'Upcoming jobs or Run now', 'wide'],
  ['kanban', 'Board counts & top cards', 'wide'],
  ['live-peek', 'Watch bots browse or use screen', 'wide'],
  ['group-chat', 'Live room status & preview', 'small'],
  ['chat-session', 'Pin any specific conversation', 'small'],
]
const plain: [string, [QuickKind, string][]][] = [
  [
    'Quick Actions',
    [
      ['new-chat', 'Bot, project and words'],
      ['memo', 'Bot'],
      ['talk', 'Bot'],
      ['send', 'Bot and words'],
      ['open-chat', 'Bot'],
      ['add-task', 'Bot'],
      ['run-job', 'Job'],
    ],
  ],
  [
    'Shortcuts and sections',
    [
      ['quick-ask', 'Prompt right on Favorites'],
      ['prompt', 'From your prompt library'],
      ['slash-command', 'Run a favorite command'],
      ['routine', 'Run several steps at once'],
      ['dashboard-page', 'Jump to a Tiles page'],
      ['files-folder', 'Open a specific folder'],
      ['link', 'Open any web address'],
      ['section', 'Collapsible group heading'],
    ],
  ],
]

/** The card a gallery item adds, filled in with what this gateway has. */
export function sampleCard(
  kind: QuickKind,
  size: QuickSize,
  page: string,
  bot?: Bot,
  goal?: Goal,
): QuickAction {
  const base = {
    ...resizeAction(createAction(kind, page, bot?.id ?? ''), size),
    gatewayId: get().host?.gatewayId,
  }
  if (base.bot) base.botName = bot?.name
  if (kind === 'goal' && goal) return { ...base, name: goal.title, goalId: goal.id, goalName: goal.title }
  if (kind === 'bot-card' && bot) return { ...base, name: bot.name }
  if (kind === 'inline-ask' && bot) return { ...base, name: 'Ask ' + bot.name }
  return { ...base, name: names[kind] ?? base.name }
}
// The names the iPhone gives new cards. They are shared, so both save the same ones.
const names: Partial<Record<QuickKind, string>> = {
  proactivity: 'Proactivity',
  'inline-ask': 'Inline Ask',
  'active-runs': 'Active Now',
  'bot-card': 'Live Bot',
  goal: 'Goal Progress',
  'gateway-status': 'Gateway',
  'live-peek': 'Browser & Screen',
  'group-chat': 'Group Chat',
  'chat-session': 'Pinned Chat',
  tasks: 'Today’s Tasks',
}
// These need a choice of their own before they show anything.
const chooses = new Set<QuickKind>(['goal', 'group-chat', 'chat-session'])

/** Draws its card only once it has been on screen, so opening the gallery does not read everything at once. */
function Preview({ a, bot }: { a: QuickAction; bot: Bot }) {
  const box = useRef<HTMLDivElement>(null)
  const [seen, show] = useState(false)
  useEffect(() => {
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) show(true)
    })
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const problem = unavailable(a)
  const Icon = workIcons.get(a.symbol) ?? Plus
  return (
    <div className="qa-preview" ref={box} inert aria-hidden="true">
      <div className="qa-card" data-color={a.color}>
        <div className="qa-card-head">
          <h3>
            <Icon size={17} />
            {a.name}
          </h3>
        </div>
        {problem ? (
          <small>{errorWords(problem)}</small>
        ) : !seen ? null : a.kind === 'limits' ? (
          <LimitsCard bot={bot} action={a} open={() => {}} />
        ) : (
          <LiveCards a={a} tick={0} preview refresh={() => {}} launch={() => {}} />
        )}
      </div>
    </div>
  )
}

/** The layout as small blocks, before it is added. */
function Sketch({ layout, bot }: { layout: FavoriteLayout; bot: Bot }) {
  const cards = layoutCards(layout, { page: 'main', bot, goal: { id: 'sketch', title: 'Goal' } })
  return (
    <span className="qa-sketch" aria-hidden="true">
      {cards.map((a, i) => (
        <span key={i} data-color={a.color} data-size={a.size ?? (a.wide ? 'wide' : 'small')} />
      ))}
    </span>
  )
}
function Layouts({
  bot,
  page,
  goal,
  add,
}: {
  bot: Bot
  page: string
  goal?: Goal
  add: (cards: QuickAction[]) => void
}) {
  return (
    <div className="qa-layouts">
      {(Object.keys(favoriteLayouts) as FavoriteLayout[]).map((layout) => (
        <button
          key={layout}
          className="secondary"
          aria-description={uiText(favoriteLayouts[layout].detail)}
          onClick={() => add(layoutCards(layout, { page, bot, goal, gatewayId: get().host?.gatewayId }))}
        >
          <Sketch layout={layout} bot={bot} />
          <strong>{uiText(favoriteLayouts[layout].title)}</strong>
          <small aria-hidden="true">{uiText(favoriteLayouts[layout].detail)}</small>
        </button>
      ))}
    </div>
  )
}
// Layouts and the goal card use the first active goal, as on the iPhone. Tasks may be off or offline.
function useGoal() {
  const { value } = useResource(async () => {
    const list = await window.hq.call('tasks', { profile: 'default' }).catch(() => undefined)
    return list?.enabled === false ? undefined : list?.goals?.find((g) => g.status === 'active')
  }, [])
  return value && { id: value.id, title: value.title }
}

type Props = {
  bot: Bot
  page: string
  addLayout: (cards: QuickAction[], replace: boolean) => void
  close: () => void
}
export function StarterLayouts({ bot, page, addLayout, close }: Props) {
  const goal = useGoal()
  const [replace, choose] = useState(true)
  return (
    <Dialog label={uiText('Starter Layouts')} className="qa-dialog qa-gallery" onClose={close} header>
      <div className="dialog-body qa-form">
        <div className="qa-toggle">
          <Toggle label={uiText('Replace Current Page')} on={replace} change={choose} />
          <span>
            {uiText('Replace Current Page')}
            <small>
              {replace
                ? uiText('Replaces the cards on this Favorites page.')
                : uiText('Adds the layout’s cards below your current ones.')}
            </small>
          </span>
        </div>
        <Layouts bot={bot} page={page} goal={goal} add={(cards) => addLayout(cards, replace)} />
      </div>
    </Dialog>
  )
}

export function Gallery({
  bot,
  page,
  pins,
  edit,
  add,
  addLayout,
  custom,
  close,
}: Props & {
  /** Tiles that are a Favorite already. */
  pins: string[]
  edit: (a: QuickAction) => void
  add: (a: QuickAction) => void
  custom: () => void
}) {
  const [query, search] = useState('')
  const claw = useHQ((s) => isOpenClaw(s.host))
  const host = useHQ((s) => s.host)
  const bots = useHQ((s) => s.bots)
  const hidden = useHQ((s) => s.prefs.hiddenArtifacts)
  const approved = useHQ((s) => s.prefs.tilePreviews)
  usePluginPages(true)
  const goal = useGoal()
  const board = useResource(() => window.hq.call('tiles', { action: 'list' }), []).value
  const term = query.trim()
  const gatewayId = host?.gatewayId
  // One card per kind for as long as the gallery is open, so a preview keeps what it has read.
  const samples = useMemo(
    () => new Map(live.map(([kind, , size]) => [kind, sampleCard(kind, size, page, bot, goal)])),
    [page, bot.id, goal?.id, gatewayId],
  )
  const make = (kind: QuickKind, extra: Partial<QuickAction> = {}): QuickAction => ({
    ...createAction(kind, page, bot.id),
    gatewayId,
    ...extra,
  })
  const matches = (kind: QuickKind, detail: string) =>
    !term ||
    labelMatches(actionNames[kind], term) ||
    labelMatches(detail, term) ||
    (kind + ' ' + (names[kind] ?? '') + (kind === 'limits' ? ' allowance quota reset' : ''))
      .toLowerCase()
      .includes(term.toLowerCase())
  const cards = live.filter(
    ([kind, detail]) => liveKinds.has(kind) && !(claw && kind === 'limits') && matches(kind, detail),
  )
  const tiles = (board?.pins ?? []).filter(
    (pin) =>
      visibleFavoriteTile(pin, bots, hidden) &&
      !pins.includes(pin.id) &&
      tileName(pin).toLowerCase().includes(term.toLowerCase()),
  )
  const groups = plain
    .map(([title, rows]) => ({ title, rows: rows.filter(([kind, detail]) => matches(kind, detail)) }))
    .filter((g) => g.rows.length)
  const pages = pageChoices(host).filter(
    ([id, name]) =>
      !term || name.toLowerCase().includes(term.toLowerCase()) || id.includes(term.toLowerCase()),
  )
  const findChats = matches('search', 'Search all chats')
  const tileCard = (pin: Tile) =>
    make('dashboard-tile', { name: tileName(pin), pin: pin.id, pinName: tileName(pin) })
  const empty = !cards.length && !tiles.length && !groups.length && !pages.length && !findChats
  return (
    <Dialog label={uiText('Add to Favorites')} className="qa-dialog qa-gallery" onClose={close} header>
      <div className="dialog-body qa-form">
        <input
          type="search"
          data-focus
          aria-label={uiText('Find an action')}
          placeholder={uiText('Search cards, tiles, actions and pages')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {!term && !host?.readOnly && (
          <button className="secondary qa-custom" onClick={custom}>
            <Sparkles size={20} aria-hidden="true" />
            <span>
              <strong>{uiText('Build a Custom Tile')}</strong>
              <small>
                {uiText('Describe a tracker, PR list, or live chart and Hermes builds it right here.')}
              </small>
            </span>
          </button>
        )}
        {!!cards.length && (
          <section>
            <h3>{uiText('Live Cards')}</h3>
            <p>{uiText('Choose a preview to customize it, or + to add it right away.')}</p>
            <div className="qa-samples">
              {cards.map(([kind, detail]) => {
                const sample = samples.get(kind)!
                return (
                  <div className="qa-sample" key={kind + (goal?.id ?? '')}>
                    <Preview a={sample} bot={bot} />
                    <div>
                      <button
                        className="qa-sample-open"
                        aria-label={uiText(actionNames[kind])}
                        aria-description={uiText(detail)}
                        onClick={() => edit(make(kind))}
                      >
                        <strong>{uiText(actionNames[kind])}</strong>
                        <small>{uiText(detail)}</small>
                      </button>
                      {!chooses.has(kind) && (
                        <Button
                          icon={Plus}
                          label={uiText('Add %@').replace('%@', uiText(actionNames[kind]))}
                          onClick={() => add({ ...sample, id: crypto.randomUUID() })}
                        />
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        )}
        {!term && (
          <section>
            <h3>{uiText('Starter Layouts')}</h3>
            <p>{uiText('Complete setups you can add to this page.')}</p>
            <Layouts bot={bot} page={page} goal={goal} add={(list) => addLayout(list, false)} />
          </section>
        )}
        {!!tiles.length && board && (
          <section>
            <h3>{uiText('Your Tiles')}</h3>
            <div className="qa-samples">
              {tiles.map((pin) => (
                <div className="qa-sample" key={pin.id}>
                  <div className="qa-preview">
                    <TileFace pin={pin} show={approved.includes(board.previewKeys[pin.id])} />
                  </div>
                  <div>
                    <button className="qa-sample-open" onClick={() => edit(tileCard(pin))}>
                      <strong>{tileName(pin)}</strong>
                    </button>
                    <Button
                      icon={Plus}
                      label={uiText('Add %@').replace('%@', () => tileName(pin))}
                      onClick={() => add(tileCard(pin))}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
        {groups.map(({ title, rows }) => (
          <section key={title}>
            <h3>{uiText(title)}</h3>
            <div className="qa-options">
              {rows.map(([kind, detail]) => {
                const Icon = workIcons.get(symbols[kind][0]) ?? Plus
                return (
                  <button
                    className="secondary"
                    key={kind}
                    aria-label={uiText(actionNames[kind])}
                    aria-description={uiText(detail)}
                    onClick={() => edit(make(kind))}
                  >
                    <Icon size={17} aria-hidden="true" />
                    <span>
                      {uiText(actionNames[kind])}
                      <small>{uiText(detail)}</small>
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        ))}
        {(!!pages.length || findChats) && (
          <section>
            <h3>{uiText('Pages')}</h3>
            <div className="qa-options">
              {pages.map(([id, name]) => (
                <button
                  className="secondary"
                  key={id}
                  aria-label={uiText('%@ page').replace('%@', () => name)}
                  onClick={() => edit(make('page', { name, page: savedPage(id), pageName: name }))}
                >
                  {name}
                </button>
              ))}
              {findChats && (
                <button className="secondary" onClick={() => edit(make('search', { name: 'Search Chats' }))}>
                  {uiText('Search Chats')}
                </button>
              )}
            </div>
          </section>
        )}
        {empty && (
          <p role="status">{uiText('No cards, actions, or pages match “%@”.').replace('%@', () => term)}</p>
        )}
      </div>
    </Dialog>
  )
}
