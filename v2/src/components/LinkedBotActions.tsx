import { uiText } from '../shared/localization'
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
  type MouseEvent,
} from 'react'
import { BotChatRows, chatModeMenu } from './BotChats'
import { placement } from '../shared/chatPlacement'
import type { LinkedChildren } from '../shared/linkedBots'
import { windowHidden } from '../windowVisibility'
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Info,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  SlidersHorizontal,
  Unlink,
} from 'lucide-react'
import { linkedPinLayout, linkedRows, type LinkedPlacement, type LinkedTarget } from '../shared/linkedBots'
import { errorText } from '../shared/identity'
import { set, toast, useHQ } from '../store'
import { LinkedFace, openLinkedBot, openLinkedProfile, showLinkedBots } from './LinkedBots'
import { navigationIcons } from './NavigationIcon'
import { useBotSwipe } from './useBotSwipe'
import { anchor, Button, copy, Dialog, keyboardContext, Menu, menuGroups, type MenuPoint } from './ui'

type Row = ReturnType<typeof linkedRows>[number]
const target = ({ source, bot }: Row): LinkedTarget => ({ id: source.id, profile: bot.profile })
const key = ({ source, bot }: Row) => JSON.stringify([source.id, bot.profile])
const dragType = 'application/x-hq-linked-bot'

function LinkedButton({ history, ...props }: ComponentProps<'button'> & { history: () => void }) {
  const swipe = useBotSwipe(history)
  return <button {...props} {...swipe} />
}

// Follow the linked roster's existing refreshes. One request per visible
// source, independent completion, no persisted titles or local shortcuts.
function useChildren(rows: Row[], botChats: Record<string, string>) {
  const sources = useHQ((s) => s.linkedBots)
  const mode = useHQ((s) => s.prefs.chatsUnder)
  const enabled = useHQ((s) => !s.gatewayOpen && s.status === 'online')
  const groups = new Map<string, { profile: string; mode: string }[]>()
  if (enabled)
    for (const row of rows) {
      const choice = placement(botChats[key(row)] ?? mode)
      if (choice === 'off') continue
      const choices = groups.get(row.source.id) ?? []
      choices.push({ profile: row.bot.profile, mode: choice })
      groups.set(row.source.id, choices)
    }
  const query = JSON.stringify([...groups])
  const [results, update] = useState<{ query: string; rows: LinkedChildren[] }>({ query: '', rows: [] })
  useEffect(() => {
    if (!groups.size || windowHidden()) {
      update((previous) => (previous.rows.length ? { query: '', rows: [] } : previous))
      return
    }
    let live = true
    for (const [id, choices] of groups) {
      void window.hq
        .call('linkedSidebar', { id, choices })
        .catch(() => [])
        .then((children) => {
          if (live)
            update((previous) => ({
              query,
              rows: [
                ...(previous.query === query ? previous.rows.filter((row) => row.id !== id) : []),
                ...children,
              ],
            }))
        })
    }
    return () => {
      live = false
    }
  }, [query, sources])
  return new Map(
    (results.query === query ? results.rows : []).map((row) => [JSON.stringify([row.id, row.profile]), row]),
  )
}

// Keep linked pins in the normal pin area without putting source identifiers
// into the local roster, synchronized preferences or the drag pasteboard.
export function useLinkedBotRows(localPins: number) {
  const sources = useHQ((s) => s.linkedBots) ?? []
  const visibility = useHQ((s) => s.prefs.botVisibility)
  const tiles = useHQ((s) => s.prefs.pinnedLook !== 'rows')
  const [menu, show] = useState<{ key: string; at: MenuPoint }>()
  const [remove, confirm] = useState<Row>()
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const drag = useRef<Row | null>(null)
  const pinned = linkedRows(sources, true)
  const regular = linkedRows(sources, false)
  const slots = Math.max(0, 6 - localPins)
  const layout = linkedPinLayout(pinned.slice(0, slots), localPins)
  const botChats = useHQ((s) => s.prefs.botChats)
  const children = useChildren(
    [
      ...(!tiles && visibility !== 'none' ? pinned.slice(0, slots) : []),
      ...(!visibility || visibility === 'all' ? [...pinned.slice(slots), ...regular] : []),
    ],
    botChats,
  )

  async function change(row: Row, placement: LinkedPlacement) {
    if (busy) return
    const isPin = row.bot.pinOrder !== undefined
    const list = isPin ? pinned : regular
    const i = list.findIndex((r) => key(r) === key(row))
    const next = placement.kind === 'unlink' ? (list[i + 1] ?? list[i - 1]) : row
    fail('')
    saving(true)
    try {
      const result = await window.hq.call('linkedBots', { placement })
      set({ linkedBots: result.sources })
      confirm(undefined)
      requestAnimationFrame(() => {
        // Moving between rows and pins remounts the button. Do not steal focus
        // if the user has moved elsewhere during the secure write.
        const previous = buttons.current.get(key(row))
        if (document.activeElement !== document.body && document.activeElement !== previous) return
        const button = next && buttons.current.get(key(next))
        const fallback = document.querySelector<HTMLElement>('#bot-list .side-top [aria-haspopup="menu"]')
        const destination = button ?? fallback
        destination?.focus()
      })
    } catch (error) {
      if (placement.kind === 'unlink') fail(errorText(error))
      else toast(error)
    } finally {
      saving(false)
    }
  }
  function place(row: Row, pin: boolean, index?: number) {
    if (pin) void change(row, { ...target(row), kind: 'pin', localCount: localPins, slot: index })
    else
      void change(row, {
        ...target(row),
        kind: 'move',
        at: index === undefined ? undefined : target(regular[index]),
      })
  }
  function dragOver(e: DragEvent) {
    if (drag.current && e.dataTransfer.types.includes(dragType)) e.preventDefault()
  }
  function drop(e: DragEvent, pin: boolean, index?: number) {
    const row = drag.current
    if (!row || !e.dataTransfer.types.includes(dragType)) return
    drag.current = null
    e.preventDefault()
    e.stopPropagation()
    if (!pin && index === undefined && row.bot.pinOrder === undefined) return
    place(row, pin, index)
  }
  function render(row: Row, tile = false) {
    const { bot, source } = row
    const id = key(row)
    const pin = bot.pinOrder !== undefined
    const title = bot.name + ' · @' + bot.profile + ' · ' + source.name
    const history = () => openLinkedBot(source.id, bot.profile, true)
    const at = menu?.key === id ? menu.at : undefined
    const more = (e: MouseEvent<HTMLElement>) => {
      e.preventDefault()
      e.stopPropagation()
      const point =
        e.type === 'contextmenu'
          ? {
              x: e.clientX,
              y: e.clientY,
              trigger: (e.target as Element).closest('button') ?? buttons.current.get(id),
            }
          : anchor(e, false, true)
      show(at && at.trigger === point.trigger ? undefined : { key: id, at: point })
    }
    const list = pin ? layout : regular
    function actions() {
      const index = list.indexOf(row)
      return menuGroups(
        [
          {
            label: uiText("Edit Bot"),
            icon: Pencil,
            detail: 'Name and face · Opens in ' + source.name,
            action: () => openLinkedProfile(target(row), 'edit'),
          },
          {
            label: uiText("Bot Info"),
            icon: Info,
            detail: 'Opens in ' + source.name,
            action: () => openLinkedProfile(target(row), 'info'),
          },
          { label: uiText("Copy Bot handle"), icon: Copy, action: () => void copy('@' + bot.profile) },
          { label: uiText("Chat history"), icon: navigationIcons.history, action: history },
          chatModeMenu({ id, name: bot.name, pinned: pin }, { botChats }),
        ],
        [
          { label: pin ? uiText("Unpin Bot") : uiText("Pin Bot"), icon: pin ? PinOff : Pin, action: () => place(row, !pin) },
          {
            label: uiText("Move up"),
            icon: ArrowUp,
            disabled: index <= (pin && localPins ? 1 : 0),
            action: () => place(row, pin, index - 1),
          },
          {
            label: uiText("Move down"),
            icon: ArrowDown,
            disabled: index < 0 || index === list.length - 1,
            action: () => place(row, pin, index + 1),
          },
        ],
        [
          {
            label: uiText("Unlink Bot"),
            icon: Unlink,
            danger: true,
            action: () => {
              fail('')
              confirm(row)
            },
          },
        ],
      )
    }
    const group = !tile && children.get(id)
    return (
      <Fragment key={id}>
        <div
          className={'bot-entry linked-bot' + (tile ? ' tile' : '')}
          draggable
          onContextMenu={more}
          onDragStart={(e) => {
            drag.current = row
            e.dataTransfer.setData(dragType, 'move')
            e.dataTransfer.effectAllowed = 'move'
          }}
          onDragEnd={() => {
            drag.current = null
          }}
          onDrop={(e) => drop(e, pin, list.indexOf(row))}
        >
          <LinkedButton
            history={history}
            className="bot-button"
            title={title}
            aria-label={pin ? title + ' · Pinned Bot' : title}
            onKeyDown={keyboardContext}
            ref={(el) => {
              if (el) buttons.current.set(id, el)
              else buttons.current.delete(id)
            }}
            aria-keyshortcuts="Shift+F10"
            onClick={() => openLinkedBot(source.id, bot.profile)}
          >
            <span className="bot-portrait">
              <LinkedFace bot={bot} size={tile ? 60 : 40} />
            </span>
            <span className="bot-text">
              <span className="bot-name">{bot.name}</span>
              <small>
                {source.name}
                {!tile && ' · @' + bot.profile}
              </small>
            </span>
          </LinkedButton>
          <Button
            icon={MoreHorizontal}
            plain
            size={17}
            className="row-more"
            label={'Actions for @' + bot.profile + ' · ' + source.name}
            aria-description={bot.name}
            aria-haspopup="menu"
            aria-expanded={!!at}
            onClick={more}
            onKeyDown={keyboardContext}
          />
          {!tile && (
            <Button
              icon={navigationIcons.history}
              plain
              size={17}
              className="row-more linked-history"
              label={'Chat history for @' + bot.profile + ' · ' + source.name}
              aria-description={bot.name}
              aria-haspopup="dialog"
              onClick={history}
            />
          )}
          {at && (
            <Menu
              at={at}
              items={actions()}
              close={() => {
                show(undefined)
                buttons.current.get(id)?.focus({ preventScroll: true })
              }}
            />
          )}
        </div>
        {group && (
          <BotChatRows
            label={title}
            shown={group.shown}
            more={group.more}
            partial={group.partial}
            open={(sid) => openLinkedBot(source.id, bot.profile, false, group.offer, sid)}
            history={() => openLinkedBot(source.id, bot.profile, true, group.offer)}
          />
        )}
      </Fragment>
    )
  }
  const rows = [...pinned.slice(slots), ...regular]
  return {
    pins:
      visibility === 'none' ? [] : layout.map((row) => (typeof row === 'number' ? row : render(row, tiles))),
    dragOver,
    drop,
    group: (!visibility || visibility === 'all') && rows.length > 0 && (
      <section className="bot-group" aria-label={uiText("Linked Bots")}>
        <div className="group-title">
          <span>{uiText("Linked Bots")}</span>
          <Button
            plain
            icon={SlidersHorizontal}
            size={15}
            label={uiText("Manage linked Bots")}
            onClick={showLinkedBots}
          />
        </div>
        {rows.map((row) => render(row))}
      </section>
    ),
    confirmation: remove && (
      <Dialog
        header
        label={uiText("Unlink Bot")}
        onClose={() => {
          if (!busy) confirm(undefined)
        }}
        footer={
          <>
            <button className="secondary" disabled={busy} data-focus onClick={() => confirm(undefined)}>
              {uiText("Cancel")}
            </button>
            <button
              className="secondary danger"
              disabled={busy}
              onClick={() =>
                void change(remove, { ...target(remove), kind: 'unlink', all: remove.source.all })
              }
            >
              {uiText("Unlink Bot")}
            </button>
          </>
        }
      >
        <div className="dialog-body">
          <p>
            {uiText("Unlink")} {remove.bot.name} (@{remove.bot.profile}) here? The Bot and its chats stay on{' '}
            {remove.source.name}.
          </p>
          {remove.source.all && (
            <p>
              This turns off All Bots from {remove.source.name}. Other Bots stay linked, and new Bots won’t be
              added automatically.
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      </Dialog>
    ),
  }
}
