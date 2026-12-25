import { useEffect, useRef, useState } from 'react'
import {
  Calendar,
  Circle,
  CircleAlert,
  CircleCheck,
  Columns2,
  FileText,
  Lightbulb,
  MessageSquareText,
  Search,
  ThumbsDown,
  type LucideIcon,
} from 'lucide-react'
import {
  atLeast,
  pluginName,
  type CheckItem,
  type CheckOverview,
  type CheckRequest,
} from '../../shared/checkins'
import { cardsFor } from '../../shared/chatCards'
import { errorText, keyFor } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import {
  actionTitle,
  cardCounts,
  cardItems,
  gatewayZone,
  notInstalled,
  rowLimit,
  rowLook,
  scannedWords,
  statusLine,
  turnedOnWords,
  usageWords,
} from '../../shared/proactivity'
import type { QuickAction } from '../../shared/quickActions'
import { openPluginPlace, usePluginPages } from '../../pluginPages'
import { pluginPageId } from '../../shared/pluginPages'
import { get, loadMain, selectBot, settings, startSuggestion, useHQ } from '../../store'
import { useSuggestions } from '../../suggestions'
import { windowHidden } from '../../windowVisibility'
import { ResultCards } from '../ResultCards'
import { Button, Dialog, Feedback, keyboardContext, Menu, useResource, type MenuPoint } from '../ui'
import { verifyFavorite } from './launch'
import { favoriteSize } from './targets'

const icons: Record<string, LucideIcon> = {
  calendar: Calendar,
  followup: MessageSquareText,
  draft: FileText,
  research: Search,
  compare: Columns2,
  overdue: CircleAlert,
  open: Circle,
}
type Notice = { text: string; undo?: string; failed?: boolean; chat?: boolean }

/** Opens the Bot's chat at its newest suggestions. A chat without any stays at its newest message. */
async function openDeck(profile: string) {
  await selectBot(profile)
  const key = keyFor(profile)
  for (let i = 0; i < 60; i++) {
    await new Promise((done) => setTimeout(done, 100))
    if (get().key !== key || get().workspace) return
    const card = [...document.querySelectorAll('.result-card.proactive')].at(-1)
    if (card) return card.scrollIntoView({ block: 'center' })
  }
}

/** A prepared draft may never have been in the chat. The plugin's own page has it, or its settings when there is no page. */
function openDraft(profile: string) {
  if (get().host?.pluginPages?.some((page) => page.name === pluginName && page.profiles.includes(profile)))
    void openPluginPlace(pluginPageId(pluginName), profile)
  else settings('Check-ins', profile)
}

/** Check-ins for one Bot: what waits on you, what is open, and the next check-in. A preview only reads. */
export function ProactivityCard({
  a,
  tick,
  preview = false,
}: {
  a: QuickAction
  tick: number
  preview?: boolean
}) {
  const profile = a.bot || 'default'
  const name = useHQ((s) => s.bots.find((b) => b.id === profile)?.name) || profile
  const writable = useHQ((s) => s.status === 'online' && !s.host?.readOnly) && !preview
  const data = useResource(
    () => window.hq.call('checkins', { profile, action: 'overview' }),
    [profile, tick],
    true,
  )
  const overview = data.value
  const enabled = !!overview?.status.settings.enabled
  // Choices made in the chat or on another device leave the card at once.
  const deck = useSuggestions(enabled && !preview ? profile : '')
  const [started, start] = useState<string[]>([])
  const handled = (id: string) =>
    started.includes(id) || ['hidden', 'started', 'expired'].includes(deck.snapshot?.states[id] ?? '')
  const [busy, wait] = useState('')
  const pending = useRef(false)
  const [notice, say] = useState<Notice>()
  const [review, ask] = useState(false)
  const [menu, open] = useState<{ item: CheckItem; at: MenuPoint }>()
  usePluginPages(!preview && !!overview?.items.some((item) => item.draft), profile)
  const checking = !!overview?.status.live?.checking
  const { reload } = data
  // A check-in takes a minute or two. Look every five seconds, for three minutes at most.
  const looks = useRef(0)
  useEffect(() => {
    if (!checking || preview) {
      looks.current = 0
      return
    }
    if (data.loading || looks.current >= 36) return
    const timer = window.setTimeout(() => {
      looks.current++
      if (!windowHidden()) reload()
    }, 5000)
    return () => clearTimeout(timer)
  }, [checking, data.loading, preview, reload])
  useEffect(() => {
    if (!notice || notice.failed) return
    const timer = window.setTimeout(
      () => say((now) => (now === notice ? undefined : now)),
      notice.undo ? 5000 : 8000,
    )
    return () => clearTimeout(timer)
  }, [notice])

  // Suggestions of an older plugin are only in the chat.
  const key = keyFor(profile)
  const thread = useHQ((s) => s.threads[key])
  const inChat = enabled && !overview?.status.live?.listsTasks && !preview
  const older = inChat
    ? thread?.rows.findLast((m) => cardsFor(m).some((c) => c.kind === 'proactive'))
    : undefined
  useEffect(() => {
    if (inChat && !thread) void loadMain(profile).catch((e) => say({ text: errorText(e), failed: true }))
  }, [profile, inChat, !!thread])

  async function act(id: string, work: () => Promise<Notice | undefined>, failed?: string) {
    if (pending.current || !writable) return
    pending.current = true
    wait(id)
    say(undefined)
    try {
      verifyFavorite(a)
      say(await work())
    } catch (e) {
      say({ text: failed ? failed + ' ' + errorText(e) : errorText(e), failed: true })
    } finally {
      pending.current = false
      wait('')
    }
  }
  const request = async (q: CheckRequest) => {
    const next = await window.hq.call('checkins', q)
    data.reloadWith(next)
    return next
  }
  const checkIn = () =>
    act('now', async () => {
      await request({ profile, action: 'now' })
      return { text: uiText('Check-in started'), chat: true }
    })
  const turnOn = ({ status }: CheckOverview) =>
    act('on', async () => {
      ask(false)
      const next = await request({
        profile,
        action: 'change',
        version: status.version,
        before: { enabled: status.settings.enabled },
        changes: { enabled: true },
      })
      return { text: turnedOnWords(next.status, name) }
    })
  const pause = ({ status }: CheckOverview) =>
    act('pause', async () => {
      await request({
        profile,
        action: 'change',
        version: status.version,
        before: { paused_until: status.settings.paused_until },
        changes: { paused_until: status.paused ? '' : 'tomorrow' },
      })
      return undefined
    })
  const run = (item: CheckItem) => {
    const { action } = rowLook(item)
    if (action === 'open') return openDraft(profile)
    if (item.kind === 'task')
      return void act(item.id, async () => {
        await startSuggestion(profile, item.id, item.title)
        start((ids) => [...ids, item.id])
        await selectBot(profile)
        return undefined
      })
    const { kind } = item
    void act(item.id, async () => {
      await request({ profile, action: 'respond', kind, id: item.id, title: item.title, accept: true })
      return undefined
    })
  }
  const notThis = (item: CheckItem) => {
    const { kind } = item
    if (kind === 'task')
      return void act(item.id, async () =>
        (await deck.choose(item.id, 'hide'))
          ? { text: uiText('Hidden · Fewer like this'), undo: item.id }
          : { text: uiText('Couldn’t remove it. Try again.'), failed: true },
      )
    void act(
      item.id,
      async () => {
        await request({ profile, action: 'respond', kind, id: item.id, title: item.title, accept: false })
        return { text: uiText(kind === 'loop' ? 'Removed from open items' : 'Hidden · Fewer like this') }
      },
      uiText('Couldn’t remove it. Try again.'),
    )
  }
  const undo = (id: string) =>
    act(id, async () => {
      if (!(await deck.choose(id, 'undo')))
        return { text: uiText('Couldn’t undo. It stays hidden.'), failed: true }
      reload()
      return undefined
    })

  const conversation = (
    <button className="link" onClick={() => void openDeck(profile)}>
      {uiText('Open conversation')}
    </button>
  )
  if (!overview) {
    if (data.error === notInstalled)
      return (
        <>
          <strong>{uiText('Not Installed')}</strong>
          <small>{uiText('Install Proactivity in Settings for morning check-ins and open items.')}</small>
          <button className="secondary" onClick={() => settings('Check-ins', profile)}>
            {uiText('Set Up Proactivity')}
          </button>
        </>
      )
    return (
      <>
        <Feedback loading={data.loading} error={data.error} reload={reload} />
        {data.error && (
          <button className="link" onClick={() => settings('Check-ins', profile)}>
            {uiText('Check-in settings')}
          </button>
        )}
      </>
    )
  }
  const { status } = overview
  const said = notice && (
    <div className="qa-buttons">
      <small role={notice.failed ? 'alert' : 'status'}>{notice.text}</small>
      {notice.undo && deck.undo?.id === notice.undo && (
        <button className="link" disabled={!!busy} onClick={() => void undo(notice.undo!)}>
          {uiText('Undo')}
        </button>
      )}
      {notice.chat && (
        <button className="link" onClick={() => void openDeck(profile)}>
          {uiText('Open Chat')}
        </button>
      )}
    </div>
  )
  const stale = data.error && <small role="alert">{errorWords(data.error)}</small>
  if (!status.settings.enabled)
    return (
      <>
        <strong>
          @{profile} · {uiText('Off')}
        </strong>
        <p>{uiText('Proactivity Is Off')}</p>
        <small>{uiText('Nothing is read, noted, or sent for %@.').replace('%@', () => name)}</small>
        <button className="primary" disabled={!writable || !!busy} onClick={() => ask(true)}>
          {busy === 'on' ? uiText('Turning On…') : uiText('Turn On')}
        </button>
        {said}
        {stale}
        <button className="link" onClick={() => settings('Check-ins', profile)}>
          {uiText('Check-in settings')}
        </button>
        {review && (
          <Dialog
            label={uiText('Turn On Proactivity for %@?').replace('%@', () => name)}
            header
            className="qa-dialog"
            onClose={() => ask(false)}
            footer={
              <>
                <button className="secondary" onClick={() => ask(false)}>
                  {uiText('Cancel')}
                </button>
                <button
                  className="primary"
                  data-focus
                  disabled={!writable || !!busy}
                  onClick={() => void turnOn(overview)}
                >
                  {uiText('Turn On')}
                </button>
              </>
            }
          >
            <div className="dialog-body qa-form">
              <p>
                {uiText(
                  'Proactivity lets your bot keep an eye on what you’ve left open (replies you owe, deadlines, trips) and tell you in its chat. It only reads; it never sends, books or changes anything for you.',
                )}
              </p>
              <p>
                {uiText(
                  'It reads this bot’s 1:1 chats, its connected apps (calendar, mail, Slack, Notion) and, on your main bot, your chats with your other bots and their unanswered reports — read-only. It can optionally run read-only command-line tools. What it reads goes only to the model your bot already uses.',
                )}
              </p>
            </div>
          </Dialog>
        )}
      </>
    )

  const now = Date.now()
  const line = statusLine(status, busy === 'now', now)
  const working = checking || busy === 'now'
  const items = cardItems(overview, handled)
  const counts = cardCounts(overview, handled)
  const shown = items.slice(0, preview ? Math.min(2, rowLimit(favoriteSize(a))) : rowLimit(favoriteSize(a)))
  const zone = gatewayZone(status)
  const words = [
    counts.waiting && uiText('%@ waiting').replace('%@', String(counts.waiting)),
    (counts.open || !counts.waiting) && uiText('%@ open').replace('%@', String(counts.open)),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <strong>
        @{profile} · {words}
      </strong>
      <small className={line.tone && 'qa-late'}>{line.text}</small>
      <small>
        {[
          status.settings.autonomy_mode !== 'observe' && usageWords(status),
          scannedWords(status.live?.read, now),
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
      {shown.map((item) => {
        const look = rowLook(item, zone, now)
        const Icon = icons[look.icon] ?? Lightbulb
        return (
          <div
            className="qa-checkin"
            key={item.kind + item.id}
            data-tone={look.tone}
            aria-busy={busy === item.id}
            onContextMenu={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (writable) open({ item, at: { x: e.clientX, y: e.clientY } })
            }}
          >
            <Icon size={15} aria-hidden="true" />
            <button
              title={uiText('Open the chat')}
              onKeyDown={keyboardContext}
              onClick={() => void openDeck(profile)}
            >
              {item.title}
              {look.detail && <small>{look.detail}</small>}
            </button>
            <button
              className={look.action === 'start' ? 'primary' : 'secondary'}
              disabled={!writable || !!busy}
              aria-label={actionTitle(look.action) + ' ' + item.title}
              onClick={() => run(item)}
            >
              {actionTitle(look.action)}
            </button>
            <Button
              plain
              icon={ThumbsDown}
              size={14}
              label={uiText('Not This') + ' · ' + item.title}
              disabled={!writable || !!busy}
              onClick={() => notThis(item)}
            />
          </div>
        )
      })}
      {items.length > shown.length && (
        <small>{uiText('+%@ more').replace('%@', String(items.length - shown.length))}</small>
      )}
      {!items.length && !older && (
        <div className="qa-buttons">
          <CircleCheck size={15} aria-hidden="true" />
          <span>
            {working ? uiText('Checking in right now') : uiText('All Caught Up')}
            <small>
              {working
                ? uiText('Looking across chats, tasks, and connected apps.')
                : status.live?.read
                  ? uiText('Nothing waiting on you.')
                  : uiText('Offered tasks, finds, and open items appear here.')}
            </small>
          </span>
        </div>
      )}
      {said}
      {stale}
      <div className="qa-buttons">
        <button className="link" disabled={!writable || !!busy || checking} onClick={() => void checkIn()}>
          {working ? uiText('Checking…') : uiText('Check in now')}
        </button>
        {atLeast(status.version, '0.8.0-beta.1') && (
          <button className="link" disabled={!writable || !!busy} onClick={() => void pause(overview)}>
            {status.paused ? uiText('Resume') : uiText('Pause until tomorrow')}
          </button>
        )}
      </div>
      <button className="link" onClick={() => settings('Check-ins', profile)}>
        {uiText('Check-in settings')}
      </button>
      {older && thread && (
        <ResultCards
          source={older}
          cards={cardsFor(older).filter((c) => c.kind === 'proactive')}
          chatKey={key}
        />
      )}
      {conversation}
      {menu && (
        <Menu
          at={menu.at}
          close={() => open(undefined)}
          items={[{ label: uiText('Not This'), icon: ThumbsDown, action: () => notThis(menu.item) }]}
        />
      )}
    </>
  )
}
