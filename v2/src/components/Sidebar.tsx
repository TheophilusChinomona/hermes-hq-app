import { thisComputer } from '../shared/computer'
import { uiText } from '../shared/localization'
import { PageActionField, usePageQuery } from './PageActionField'
import { useShallow } from 'zustand/react/shallow'
import { faceActivity } from '../shared/faceActivity'
import { chatWorking } from '../shared/kanbanCards'
import { conversationFrame, threadMeta } from '../threadViews'
import { openWork } from '../rail'
import { workRoute } from '../shared/gatewayActions'
import { navigationIcons } from './NavigationIcon'
import { PageHeading } from './PageHeading'
import { GatewayRoster } from './GatewayRoster'
import { GatewaySwitcher } from './GatewaySwitcher'
import { showLinkedBots } from './LinkedBots'
import { useLinkedBotRows } from './LinkedBotActions'
import { linkedRows } from '../shared/linkedBots'
import { GuideInvitation } from './HQ2Guide'
import { useBotSwipe } from './useBotSwipe'
import { hasUnreadSideChat, chatOrigin, ordinaryChat } from '../shared/sessionVisibility'
import {placements} from '../shared/chatPlacement'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type DragEvent } from 'react'
import {
  UserRound as UserIcon,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  BellOff,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleUserRound,
  CircleDashed,
  CloudOff,
  Copy,
  FolderInput,
  FolderPlus,
  Keyboard,
  Laptop,
  ListFilter,
  MoreHorizontal,
  PanelLeft,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Server,
  Shapes,
  SquarePen,
  Star,
  Users,
} from 'lucide-react'
import {isMuted} from '../shared/notifications'
import { botMuteActions } from './BotMute'
import { Face } from './Face'
import { localMainBot } from '../shared/mainBot'
import { setMainBot } from './ChatKeys'
import { Button, Menu, menuGroups, keyboardContext, anchor, copy, type MenuPoint, type Action } from './ui'
import {
  command,
  editBot,
  get,
  openBotInfo,
  hasUnread,
  loadRoster,
  markSeen,
  markUnread,
  modal,
  navigate,
  newChat,
  newChatFor,
  openAgent,
  pref,
  requestCloseBotInfo,
  selectBot,
  set,
  settings,
  toast,
  toggle,
  useHQ,
} from '../store'
import type { Bot, Thread } from '../shared/types'
import { canOpenAgent, isRemote, isOpenClaw } from '../shared/availability'
import { setRosterFilter } from '../windowTabSync'
import { matchesBotView, botActivities, botKinds, botViewSort, orderBotRows, type BotActivity, type BotKind } from '../shared/botView'
import { keyFor } from '../shared/identity'
import { botStatus } from '../hq/bot-status'
import { pinnedTiles } from '../hq/pinned-model'
import { botPreview, previewLine } from '../hq/bot-preview'

export const GroupFace = memo(function GroupFace({ bot, size = 36 }: { bot: Bot; size?: number }) {
  const members = useHQ(
    useShallow((s) => {
      if (!bot.members || bot.image) return []
      const found: Bot[] = []
      for (const id of bot.members) {
        const match = s.bots.find((b) => b.id === id)
        if (match) found.push(match)
        if (found.length === 2) break
      }
      return found
    }),
  )
  if (!bot.members || bot.image) return <Face bot={bot} size={size} />
  if (members.length < 2) return <Face bot={bot} size={size} />
  return (
    <span className="group-face" style={{ width: size, height: size }}>
      <Face bot={members[0]} size={size * 0.7} />
      <Face bot={members[1]} size={size * 0.7} />
    </span>
  )
})
export function pinAction(bot: Bot) {
  return {
    label: bot.members?(bot.pinned?uiText("Unpin group"):uiText("Pin group")):bot.pinned ? uiText("Unpin Bot") : uiText("Pin Bot"),
    icon: bot.pinned ? PinOff : Pin,
    action: () => {
      const { bots, linkedBots } = get()
      const local = bots.filter((b) => b.pinned && !b.hidden).length
      if (!bot.pinned && local + linkedRows(linkedBots ?? [], true).length >= 6) {
        toast(uiText("Unpin a bot before adding another."))
        return
      }
      void editBot(bot.id, { pinned: !bot.pinned, hidden: false }).catch(toast)
    },
  }
}

import {BotChats,chatModeMenu} from './BotChats'
export function botInfoActions(bot: Bot): [Action, ...Action[]] {
  const leading = <GroupFace bot={bot} size={21} />
  if (bot.members)
    return [
      { label: uiText("Group info"), leading, action: () => modal('roomInfo', bot.id) },
      ...(bot.localRoom
        ? [{ label: uiText("Edit group members"), icon: Users, action: () => modal('members', bot.id) }]
        : []),
    ]
  return [{ label: uiText("Bot Info"), leading, action: () => openBotInfo(bot.id) }]
}

const unreadProfiles = new WeakMap<ReturnType<typeof threadMeta>, Set<string>>()
function unreadSideChats(threads: ReturnType<typeof threadMeta>) {
  const previous = unreadProfiles.get(threads)
  if (previous) return previous
  const profiles = new Set(Object.values(threads).filter(t =>
    t.requested && !t.archived && t.unread && ordinaryChat(chatOrigin(t))).map(t => t.profile))
  unreadProfiles.set(threads, profiles)
  return profiles
}

export function botStatusActions(bot: Bot, inChat = false): Action[] {
  const { prefs, threads, host } = get()
  const unread = hasUnread(bot, prefs) || get().sideUnread.has(bot.id) || hasUnreadSideChat(bot.id, threads)
  const target = bot.members ? 'group' : 'Bot'
  return [
    {
      label: 'Mark ' + (inChat ? target + ' ' : '') + (unread ? 'as read' : 'as unread'),
      icon: unread ? CheckCheck : CircleDashed,
      action: () => (unread ? markSeen(bot.id, Date.now(), true) : markUnread(bot.id)),
    },
    ...botMuteActions(bot),
    ...(!bot.primary && (isOpenClaw(host) || bot.id !== 'default') ? [pinAction(bot)] : []),
  ]
}

function botActions(bot: Bot): Action[] {
  const { prefs, bots, host } = get()
  const change = (patch: Parameters<typeof editBot>[1]) => {
    void editBot(bot.id, patch).catch(toast)
  }
  const sections = [
    ...new Set([
      ...prefs.sections,
      ...bots.filter((b) => !b.members).map((b) => b.section),
      ...(bot.members ? ['Group chats'] : []),
      'Unassigned',
    ]),
  ]
  const details = botInfoActions(bot)
  const organize: Action[] = []
  if (!bot.members) {
    if (!host?.readOnly) details.push({
      label: uiText("New chat"), icon: SquarePen, hint: '⌥ ⌘ N', action: () => newChatFor(bot.id),
    })
    details.push(
      { label: uiText("Edit Face"), icon: Shapes, action: () => modal('editFace', bot.id) },
      { label: uiText("Edit Bot"), icon: Pencil, action: () => modal('edit', bot.id) },
      { label: uiText("Share"), icon: navigationIcons.share, action: () => modal('share', bot.id) },
      { label: uiText("Copy Bot handle"), icon: Copy, action: () => void copy('@' + bot.id) },
      { label: uiText("Chat history"), icon: navigationIcons.history, action: () => modal('sessions', bot.id) },
    )
    if(isOpenClaw(host)){
      if (canOpenAgent(host, 'system', 'agentFiles') && host?.clawCatalogs?.agentFiles)
        details.push({label:uiText("Agent settings and files"),leading:<navigationIcons.advanced className="setting-mark" size={18}/>,action:()=>openAgent('system','agentFiles',bot.id)})
      if (workRoute(host, 'jobs'))
        details.push({ label: uiText("Scheduled jobs"), icon: navigationIcons.jobs, action: () => openWork('jobs', bot.id) })
    }
    if (!bot.hidden && !host?.readOnly) {
      const main = localMainBot(get()) === bot.id
      organize.push({
        label: main ? uiText("Main Bot") : uiText("Set as Main Bot"),
        icon: Star,
        checked: main,
        disabled: main,
        action: () => setMainBot(bot.id, host?.gatewayId),
      })
    }
    if (!bot.hidden) organize.push(chatModeMenu(bot, prefs))
  }
  const visibility: Action[] = []
  if (!bot.primary && (isOpenClaw(host) || bot.id !== 'default')) {
    organize.push({
      label: uiText("Move to section"),
      icon: FolderInput,
      sub: [
        ...sections.map((section) => ({
          label: section,
          choice: 'radio' as const,
          checked: bot.section === section,
          action: () => change({ section, pinned: false, hidden: false }),
        })),
        {
          label: uiText("New section"),
          icon: FolderPlus,
          divider: true,
          action: () => {
            set({ sectionName: undefined })
            modal('section', bot.id)
          },
        },
      ],
    })
    visibility.push({
      label: bot.hidden ? uiText("Unhide") : uiText("Hide from Bots"),
      icon: bot.hidden ? ArchiveRestore : Archive,
      action: () => change({ hidden: !bot.hidden, pinned: false }),
    })
  }
  return menuGroups(details, botStatusActions(bot), organize, visibility)
}
function orderedPins(visible: Bot[], order: string[], claw: boolean) {
  const main = visible.find(b=>b.primary)?.id ?? (claw ? 'main' : 'default')
  return pinnedTiles(visible, true, (b) => b.id, [main, ...order.filter((id) => id !== main)])
}

const BotPortrait = memo(function BotPortrait({ bot, tile, unread, main }: { bot: Bot; tile?: boolean; unread: boolean; main: boolean }) {
  const [tick, refresh] = useState(0)
  const { running, pose, until, cardActive } = useHQ(
    useShallow((s) => {
      const thread = conversationFrame(s.threads[keyFor(bot.id)])
      return {
        running: !!thread?.running,
        pose: faceActivity(thread),
        until: thread?.faceResult?.until,
        cardActive: chatWorking(s.chatCards, thread, bot.session),
      }
    }),
  )
  useEffect(() => {
    if (!until || until <= Date.now()) return
    const timer = setTimeout(() => refresh((n) => n + 1), until - Date.now() + 1)
    return () => clearTimeout(timer)
  }, [until, tick])
  const working = running || cardActive
  const size = tile ? 60 : 40
  // Make room for the main star or live pin badge without changing the saved face.
  const badge = unread || working ? tile : main
  const portrait = badge && bot.head?.theme === 'hq'
    ? { ...bot, usesDefaultFace: false, head: { ...bot.head, accentDot: false } }
    : bot
  return (
    <span className="bot-portrait">
      {bot.members ? <GroupFace bot={bot} size={size} /> : <Face bot={portrait} working={working} pose={pose} size={size} />}
      {tile && working && unread && <span className="unread-dot" />}
      {(unread || working || main) && (
        <span aria-hidden="true" className={`badge ${working ? 'busy' : !unread ? 'main-star' : ''}`}>
          {!working && !unread ? '★' : ''}
        </span>
      )}
    </span>
  )
})

const BotRow = memo(function BotRow({
  bot,
  main,
  claw,
  tile,
  menuOpen,
  open,
  drop,
}: {
  bot: Bot
  main: boolean
  claw: boolean
  tile?: boolean
  menuOpen?: boolean
  open: (at: MenuPoint, items: Action[], creation?: boolean, botId?: string) => void
  drop: (e: DragEvent, bot: Bot) => void
}) {
  const muted = useHQ((s) => isMuted(s.prefs, bot.id))
  const ownUnread = useHQ((s) => hasUnread(bot, s.prefs))
  const active = useHQ((s) => !s.noChat && s.active === bot.id)
  const rowState = useHQ(
    useShallow((s) => {
      const t = s.threads[keyFor(bot.id)]
      return {
        draft: t?.draft || '',
        activity: t?.activity || '',
        running: !!t?.running,
        approval: t?.prompts[0]?.type === 'approval' || !!t?.groupActions?.some((a) => a.kind === 'approval'),
        awaitingReply: !!(t?.prompts.length || t?.groupActions?.length),
        hasPrompts: !!t?.prompts.length,
        cardActive: chatWorking(s.chatCards, t, bot.session),
      }
    }),
  )
  const sideUnread = useHQ((s) => s.sideUnread.has(bot.id) || unreadSideChats(threadMeta(s)).has(bot.id))
  const unread = ownUnread || sideUnread
  const swipe = useBotSwipe(() => modal('sessions', bot.id))
  const working = rowState.running || rowState.cardActive
  const fallback = bot.description || bot.provider || 'No messages yet'
  const preview = previewLine(
    botPreview({ text: rowState.draft || bot.preview, draft: !!rowState.draft, role: fallback }),
  )
  const status = botStatus(
    {
      preview,
      approval: rowState.approval ? {} : undefined,
      awaitingReply: rowState.awaitingReply,
      working: working ? 'thinking' : null,
    },
    'row',
  )
  const summary = rowState.awaitingReply ? status.text : rowState.activity || status.text
  const more = (e: MouseEvent<HTMLElement>) => {
    e.preventDefault()
    e.stopPropagation()
    open(
      e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : anchor(e, false, true),
      botActions(bot),
      false,
      e.type === 'click' ? bot.id : undefined,
    )
  }
  return (
    <><div
      className={`bot-entry ${tile ? 'tile' : ''} ${active ? 'selected' : ''} ${unread ? 'unread' : ''}`}
      draggable={!bot.primary && (claw || bot.id !== 'default')}
      onContextMenu={more}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-hq-bot', bot.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-hq-bot')) e.preventDefault()
      }}
      onDrop={(e) => drop(e, bot)}
    >
      <button
        className="bot-button"
        {...(!bot.hidden && !bot.members && swipe)}
        onKeyDown={keyboardContext}
        data-hidden={bot.hidden||undefined}
        data-profile={bot.id}
        aria-current={active ? 'page' : undefined}
        title={bot.name}
        onClick={() => {
          if (active && get().manage) requestCloseBotInfo()
          else if (active && get().sidebarOpen) navigate('chat')
          else void selectBot(bot.id)
        }}
      >
        <BotPortrait bot={bot} tile={tile} unread={unread} main={main} />
        <span className="bot-text">
          <span className="bot-name">
            {bot.name}
            {muted && <BellOff size={12} />}
          </span>{' '}
          {!tile && <small className={rowState.hasPrompts ? 'attention' : ''}>{summary}</small>}
          {main && <span className="sr-only"> {uiText("Main Bot")}</span>}
          {unread && <span className="sr-only"> {uiText("Unread activity")}</span>}
        </span>
        {unread && !tile && <span className="unread-dot" />}
      </button>
      {!tile && (
        <Button
          icon={MoreHorizontal}
          plain
          label={uiText('Actions for %@').replace('%@', () => bot.name)}
          className="row-more"
          size={17}
          aria-haspopup="menu"
          aria-expanded={!!menuOpen}
          onClick={more}
        />
      )}
    </div>
    {!tile&&!bot.hidden&&!bot.members&&<BotChats bot={bot}/>}</>
  )
})
export function SidebarToggle({ narrow, expanded }: { narrow: boolean; expanded: boolean }) {
  const sessions = useHQ((s) => !!s.sessionPanel)
  const label = narrow
    ? expanded
      ? 'Close sidebar'
      : 'Show sidebar'
    : expanded
      ? 'Toggle compact sidebar'
      : 'Expand sidebar'
  return (
    <Button
      plain
      className="compact-toggle"
      icon={expanded ? PanelLeft : PanelLeftOpen}
      label={uiText(label)}
      title={uiText(!narrow && expanded ? 'Collapse sidebar' : label) + ' (⌘B)'}
      aria-controls={sessions ? 'session-list' : 'bot-list'}
      aria-keyshortcuts="Meta+B"
      aria-expanded={expanded}
      onClick={() => command('compact')}
    />
  )
}
export const Sidebar = memo(function Sidebar({ narrow }: { narrow: boolean }) {
  const bots = useHQ((s) => s.bots)
  // Show/Activity are temporary list filters, as on iPhone and iPad.
  const kind = useHQ((s) => s.botKind)
  const activity = useHQ((s) => s.botActivity)
  const setKind = (botKind: BotKind) => setRosterFilter({ botKind })
  const setActivity = (botActivity: BotActivity) => setRosterFilter({ botActivity })
  const working = useHQ(useShallow(s => s.bots.filter(b => {
    const t = s.threads[keyFor(b.id)]
    return t?.running || chatWorking(s.chatCards, t, b.session)
  }).map(b => b.id)))
  const [now, clock] = useState(Date.now)
  useEffect(() => {
    if (activity !== 'recent' && activity !== 'older') return
    const timer = setInterval(() => clock(Date.now()), 60_000)
    clock(Date.now())
    return () => clearInterval(timer)
  }, [activity])
  const filtered = kind !== 'all' || activity !== 'all'
  const clearFilters = () => setRosterFilter({ botKind: 'all', botActivity: 'all' })
  const status = useHQ((s) => s.status)
  const host = useHQ((s) => s.host)
  const claw = isOpenClaw(host)
  const readOnly = !!host?.readOnly
  const prefs = useHQ(
    useShallow((s) => ({
      compact: s.prefs.compact,
      botVisibility: s.prefs.botVisibility,
      showHiddenBots: s.prefs.showHiddenBots,
      flatBots: s.prefs.flatBots,
      pinnedLook: s.prefs.pinnedLook,
      botSort: s.prefs.botSort,
      chatsUnder: s.prefs.chatsUnder,
      main: localMainBot(s),
      sections: s.prefs.sections,
      collapsed: s.prefs.collapsed,
      pinned: s.prefs.pinned,
      rowOrder: s.prefs.rowOrder,
    })),
  )
  const unreadKey = useHQ((s) => {
    const side = unreadSideChats(threadMeta(s))
    return s.bots
      .filter((b) => !b.hidden && (hasUnread(b, s.prefs) || s.sideUnread.has(b.id) || side.has(b.id)))
      .map((b) => b.id)
      .join('\0')
  })
  const scroller = useRef<HTMLDivElement>(null)
  const [botQuery, findBot] = usePageQuery('bots')
  const term = botQuery.trim().toLowerCase().replace(/^@/, '')
  const [unreadAbove, above] = useState<HTMLElement>(),
    [unreadBelow, below] = useState<HTMLElement>()
  useLayoutEffect(() => {
    const el = scroller.current!
    let frame = 0
    const measure = () => {
      frame = 0
      const unread = [...el.querySelectorAll<HTMLElement>('.bot-entry.unread')]
      if (!unread.length) {
        above((old) => (old ? undefined : old))
        below((old) => (old ? undefined : old))
        return
      }
      const bounds = el.getBoundingClientRect()
      const nextAbove = unread.findLast((x) => x.getBoundingClientRect().bottom < bounds.top + 14)
      const nextBelow = unread.find((x) => x.getBoundingClientRect().top > bounds.bottom - 16)
      above((old) => (old === nextAbove ? old : nextAbove))
      below((old) => (old === nextBelow ? old : nextBelow))
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    el.addEventListener('scroll', schedule, { passive: true })
    measure()
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      el.removeEventListener('scroll', schedule)
    }
  }, [bots, unreadKey, term, prefs.botVisibility, prefs.showHiddenBots, prefs.flatBots, prefs.collapsed, prefs.pinned, prefs.rowOrder, prefs.botSort, prefs.pinnedLook, kind, activity, working])
  const jump = (item: HTMLElement) =>
    item.scrollIntoView({
      block: 'center',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  const [menu, showMenu] = useState<{ at: MenuPoint; items: Action[]; creation?: boolean; botId?: string }>()
  const open = (at: MenuPoint, items: Action[], creation = false, botId?: string) =>
    showMenu(old => at.trigger && old?.at.trigger === at.trigger ? undefined : { at, items, creation, botId })
  const { main, pins, rows, hidden, groups } = useMemo(() => {
    const matches = (b: Bot) => matchesBotView(b, kind, activity, working.includes(b.id), now)
    const visible = bots.filter((b) => !b.hidden && matches(b))
    const main = prefs.main
    const pins = prefs.botVisibility === 'none' ? [] : orderedPins(visible, prefs.pinned, claw)
    const pinnedSet = new Set(pins)
    // Sorting or dragging the flat list should move Bots without reordering their sections.
    const members = visible.filter((b) => !pinnedSet.has(b))
    const rows = orderBotRows(members, botViewSort(prefs.botSort, prefs.rowOrder), prefs.rowOrder)
    const hidden = bots.filter((b) => b.hidden && matches(b))
    const groups =
      prefs.botVisibility && prefs.botVisibility !== 'all'
        ? []
        : prefs.flatBots
          ? ['All Bots']
          : [...new Set([...prefs.sections, ...members.map((b) => b.section)])]
              .filter(section => !filtered || rows.some(b => b.section === section))
    if (hidden.length && prefs.showHiddenBots !== false && (!prefs.botVisibility || prefs.botVisibility === 'all'))
      groups.push('Hidden Bots')
    return { main, pins, rows, hidden, groups }
  }, [bots, claw, prefs.main, prefs.botVisibility, prefs.pinned, prefs.botSort, prefs.rowOrder, prefs.flatBots, prefs.sections, prefs.showHiddenBots, kind, activity, working, now])
  const linked = useLinkedBotRows(pins.length)
  const rearrange = (section: string, by: number) => {
    const next = groups.filter((g) => g !== 'Hidden Bots'),
      i = next.indexOf(section)
    next.splice(i, 1)
    next.splice(Math.max(0, i + by), 0, section)
    // Reorder only visible slots; a filter must not delete an empty or unshown user section.
    const visible = new Set(next)
    const saved = [...new Set([...prefs.sections, ...next])]
    let position = 0
    pref({ sections: saved.map(id => visible.has(id) ? next[position++] : id) })
  }
  function drop(e: DragEvent, target?: Bot, section?: string, pin = false) {
    const id = e.dataTransfer.getData('application/x-hq-bot')
    const b = bots.find((x) => x.id === id)
    if (!b || b.primary || (!claw && id === 'default') || target?.id === id || (!b.members&&(section||target?.section)==='Group chats'&&!target?.pinned)) return
    e.stopPropagation()
    e.preventDefault()
    const toPins = target?.pinned || pin
    if (toPins && !b.pinned && linked.pins.length >= 6) return toast(uiText("You can pin up to six bots."))
    const order = (toPins
      ? orderedPins(bots.filter(b => !b.hidden), prefs.pinned, claw)
      : orderBotRows(bots.filter(b => !b.hidden && !b.pinned), botViewSort(prefs.botSort, prefs.rowOrder), prefs.rowOrder)
    ).map((x) => x.id).filter((x) => x !== id)
    const to = target ? order.indexOf(target.id) : order.length
    order.splice(Math.max(toPins ? 1 : 0, to), 0, id)
    const patch = {
      pinned: !!toPins,
      hidden: false,
      section: toPins || prefs.flatBots ? b.section : section || target?.section || b.section,
    }
    const commit = () => pref(toPins ? { pinned: order } : { rowOrder: order, botSort:'manual' })
    if (b.section === patch.section && b.pinned === patch.pinned && !b.hidden) commit()
    else void editBot(id, patch).then(commit).catch(toast)
  }
  const newMenu: Action[] = [
    ...(!claw ? [{ label: uiText("New Bot"), icon: Shapes, hint: '⌥ ⇧ ⌘ N', disabled: readOnly, action: () => modal('new') }] :
      canOpenAgent(host, 'system', 'agentManager') ? [{label:uiText("Manage agents"),icon:Shapes,action:()=>openAgent('system','agentManager')}] : []),
    { label: uiText("Add Bots from gateways"), icon: Server, action: showLinkedBots },
    {
      label: main ? 'Chat with ' + bots.find(b => b.id === main)?.name : uiText("Chat with…"),
      icon: Star,
      action: () => {
        const current = localMainBot(get())
        if (get().recording) return toast(uiText("Finish recording before switching chats."))
        if (main && main === current) void selectBot(main)
        else modal('newBotChatWith')
      },
    },
    { label: uiText("New chat"), icon: SquarePen, hint: '⌥ ⌘ N', disabled: readOnly, action: newChat },
    ...(!claw ? [{ label: uiText("New group chat"), icon: Users, action: () => modal('group') }] : []),
    {
      label: uiText("New section"),
      icon: FolderPlus,
      action: () => {
        set({ sectionName: undefined })
        modal('section')
      },
    },
  ]
  const viewItems: Action[] = [
    { label: uiText("Show"), sub: botKinds.map(([id, label]) => ({
      label, choice: 'radio' as const, checked: kind === id, action: () => setKind(id),
    })) },
    { label: uiText("Activity"), sub: botActivities.map(([id, label]) => ({
      label, choice: 'radio' as const, checked: activity === id, action: () => setActivity(id),
    })) },
    {
      label: uiText("Sort by"),
      divider: true,
      sub: [
        {
          label: uiText("Recent activity"),
          choice: 'radio',
          checked: botViewSort(prefs.botSort, prefs.rowOrder) === 'recent',
          action: () => pref({ botSort: 'recent' }),
        },
        {
          label: uiText("Manual"),
          choice: 'radio',
          checked: botViewSort(prefs.botSort, prefs.rowOrder) === 'manual',
          action: () => pref({
            botSort: 'manual',
            ...(!prefs.rowOrder.length ? {
              rowOrder: orderBotRows(bots, botViewSort(prefs.botSort, prefs.rowOrder), prefs.rowOrder).map(b => b.id),
            } : {}),
          }),
        },
      ],
    },
    {
      label: uiText("Group by"),
      sub: [
        {
          label: uiText("Sections"),
          choice: 'radio',
          checked: !prefs.flatBots,
          action: () => pref({ flatBots: false }),
        },
        { label: uiText("None"), choice: 'radio', checked: !!prefs.flatBots, action: () => pref({ flatBots: true }) },
      ],
    },
    {
      label: uiText("Bots in sidebar"),
      sub: (
        [
          ['all', 'All Bots'],
          ['pins', 'Pinned Bots only'],
          ['none', 'None'],
        ] as const
      ).map(([value, label]) => ({
        label,
        choice: 'radio' as const,
        checked: (prefs.botVisibility ?? 'all') === value,
        action: () => pref({ botVisibility: value }),
      })),
    },
    {
      label: uiText("Chats under Bots"),
      sub: placements.map(([value, label]) => ({
        label,
        choice: 'radio' as const,
        checked: prefs.chatsUnder === value,
        action: () =>
          pref({ chatsUnder: value, ...(value === 'off' ? {} : { pinnedLook: 'rows' as const }) }),
      })),
    },
    {
      label: uiText("Show hidden Bots"),
      choice: 'checkbox',
      checked: prefs.showHiddenBots !== false,
      action: () => pref({ showHiddenBots: prefs.showHiddenBots === false }),
    },
  ]
  if (filtered) viewItems.push({ label: uiText("Clear filters"), divider: true, action: clearFilters })
  const arrange = menuGroups(newMenu, viewItems)
  const enter = (e: DragEvent) => {
    if (e.dataTransfer.types.includes('application/x-hq-bot')) e.preventDefault()
  }
  return (
    <aside className="sidebar" id="bot-list" aria-label={uiText("Bots")}>
      <div className="side-top window-drag">
        <PageHeading title={uiText("Bots")} />
        {!narrow && !prefs.compact && <Button plain icon={Search} label={uiText("Search")} onClick={() => modal('search')} />}
        <Button plain icon={ListFilter} size={16} label={uiText("Filter and sort Bots")}
          aria-haspopup="menu" aria-expanded={!!menu && menu.at.trigger?.getAttribute("aria-label") === "Filter and sort Bots"}
          onClick={e => open(anchor(e, false, true), viewItems)} />
        <Button
          plain
          icon={Plus}
          label={claw ? uiText("New chat") : uiText("New Bot")}
          size={21}
          disabled={readOnly}
          onClick={claw ? newChat : () => modal('new')}
          onKeyDown={e=>{
            if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
              e.preventDefault()
              const r=e.currentTarget.getBoundingClientRect()
              open({x:r.left,y:r.bottom},arrange)
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            open(anchor(e), arrange)
          }}
        />
        <Button plain icon={ChevronDown} size={15} label={claw ? uiText("Create chat or section") : uiText("Create chat or group")} aria-haspopup="menu"
          aria-expanded={!!menu?.creation}
          onClick={e => open(anchor(e, false, true), newMenu, true)} />
      </div>
      <PageActionField page="bots" query={botQuery} search={findBot} />
      {filtered && <div className="bot-filters">
        <span>{[kind !== 'all' && botKinds.find(([id]) => id === kind)?.[1],
          activity !== 'all' && botActivities.find(([id]) => id === activity)?.[1]].filter(Boolean).join(' · ')}</span>
        <button onClick={clearFilters} aria-label={uiText("Clear Bot filters")}>{uiText("Clear")}</button>
      </div>}
      {unreadAbove && (
        <button
          className="unread-jump above"
          aria-label={uiText("More unreads above")}
          onClick={() => jump(unreadAbove)}
        >
          <ArrowUp size={14} />
          <span>{uiText("More unreads")}</span>
        </button>
      )}
      <div
        className="side-scroll"
        ref={scroller}
        onDragOver={linked.dragOver}
        onDrop={e => linked.drop(e, false)}
        onContextMenu={(e) => {
          if (!e.defaultPrevented && !(e.target as HTMLElement).closest('button,.bot-entry,.group-title')) {
            e.preventDefault()
            open({ x: e.clientX, y: e.clientY }, arrange)
          }
        }}
      >
        {term ? bots.filter(b => !b.hidden && matchesBotView(b, kind, activity, working.includes(b.id), now) && [b.name, b.id].some(v => v.toLowerCase().includes(term)))
          .map(b => <BotRow key={b.id} bot={b} main={main === b.id} claw={claw} menuOpen={menu?.botId === b.id} open={open} drop={drop} />) : <>
        <GuideInvitation />
        {filtered && !pins.length && !rows.length && !hidden.length && <p className="bot-filter-empty">{uiText("No Bots match these filters.")}</p>}
        {filtered && <small className="bot-filter-scope">{uiText("Filters apply to this gateway. Linked Bots keep their own order.")}</small>}
        {prefs.botVisibility&&prefs.botVisibility!=='all'&&!linked.pins.length&&
          <button className="secondary" onClick={()=>pref({botVisibility:'all'})}>{uiText("Show all Bots")}</button>}
        <div className={prefs.pinnedLook==='rows'?'pin-rows':'pin-grid'} onDragOver={enter}
          onDrop={e => {
            linked.drop(e, true)
            if (!e.defaultPrevented) drop(e, undefined, undefined, true)
          }}>
          {linked.pins.map((entry, slot) => {
            if (typeof entry !== 'number') return entry
            const b = pins[entry]
            return <BotRow key={b.id} bot={b} main={main === b.id} claw={claw} tile={prefs.pinnedLook!=='rows'} menuOpen={menu?.botId === b.id} open={open}
              drop={e => {
                linked.drop(e, true, slot)
                if (!e.defaultPrevented) drop(e, b)
              }} />
          })}
        </div>
        {groups.map((section, index) => {
          const isHidden = section === 'Hidden Bots',
            collapsed = (isHidden||!prefs.flatBots) && prefs.collapsed.includes(section)
          const members = isHidden ? hidden : prefs.flatBots ? rows : rows.filter((b) => b.section === section)
          const actions: Action[] = [
            ...(!claw ? [{
              label: uiText("New Bot"),
              icon: Plus,
              action: () => {
                set({ sectionName: section })
                modal('new')
              },
            }] : []),
            {
              label: uiText("New section"),
              icon: FolderPlus,
              action: () => {
                set({ sectionName: undefined })
                modal('section')
              },
            },
            {
              label: uiText("Rename section"),
              divider: true,
              icon: Pencil,
              action: () => {
                set({ sectionName: section })
                modal('section')
              },
              disabled: section === 'Group chats',
            },
            {
              label: uiText("Move up"),
              icon: ArrowUp,
              divider: true,
              disabled: index === 0,
              action: () => rearrange(section, -1),
            },
            {
              label: uiText("Move down"),
              icon: ArrowDown,
              disabled: index === groups.filter((g) => g !== 'Hidden Bots').length - 1,
              action: () => rearrange(section, 1),
            },
            {
              label: uiText("Mark all as read"),
              icon: CheckCheck,
              divider: true,
              action: () => members.forEach((b) => markSeen(b.id,Date.now(),true)),
            },
          ]
          return (
            <section
              key={section}
              className="bot-group"
              onDragOver={enter}
              onDrop={(e) => !isHidden && drop(e, undefined, section)}
            >
              {(!prefs.flatBots||isHidden)&&<div
                className="group-title"
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (!isHidden) open({ x: e.clientX, y: e.clientY }, actions)
                }}
              >
                <button
                  aria-expanded={!collapsed}
                  onKeyDown={isHidden?undefined:keyboardContext}
                  onClick={() => pref({ collapsed: toggle(prefs.collapsed, section) })}
                >
                  {section}
                  {isHidden ? ' ' + members.length : ''}
                  {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} className="on-hover" />}
                </button>
                {!isHidden && (
                  <Button
                    plain
                    icon={MoreHorizontal}
                    label={uiText('%@ section actions').replace('%@', () => section)}
                    aria-haspopup="menu"
                    className="on-hover"
                    onClick={(e) => open(anchor(e), actions)}
                  />
                )}
              </div>}
              {!collapsed && members.map((b) => <BotRow key={b.id} bot={b} main={main === b.id} claw={claw} menuOpen={menu?.botId === b.id} open={open} drop={drop} />)}
            </section>
          )
        })}
        {linked.group}
        <GatewayRoster />
        {!claw && status === 'online' && !rows.length && (
          <button className="side-create" onClick={() => modal('new')}>
            <Plus size={16} />
            {uiText("New Bot")}
          </button>
        )}
        </>}
      </div>
      <div className="side-footer">
        {unreadBelow && (
          <button
            className="unread-jump below"
            aria-label={uiText("More unreads below")}
            onClick={() => jump(unreadBelow)}
          >
            <ArrowDown size={14} />
            <span>{uiText("More unreads")}</span>
          </button>
        )}
        <BotFooter />
      </div>
      {menu && <Menu {...menu} close={() => showMenu(undefined)} />}
      {linked.confirmation}
    </aside>
  )
})

function chatActivity(bots: Bot[], threads: Record<string, Thread>, cards: import('../shared/kanbanCards').CardIndex, now: number) {
  const visible = new Map(bots.filter((bot) => !bot.hidden).map((bot) => [bot.id, bot]))
  const working = new Set<string>()
  const requests = []
  let deadline = Infinity
  for (const [key, t] of Object.entries(threads)) {
    const bot = visible.get(t.profile)
    if (!bot || t.error || t.promptDisconnected || t.readonly) continue
    // Match the first request that the composer can actually show.
    const q = t.prompts[0]
    const group = t.groupActions?.some((a) => a.kind === 'approval')
    if (!group && !q) {
      if (t.running || t.submitting || chatWorking(cards, t)) working.add(t.profile)
      continue
    }
    if (!t.sid || (q?.expiresAt && q.expiresAt <= now)) continue
    if (q?.expiresAt) deadline = Math.min(deadline, q.expiresAt)
    const approval = group || q.type === 'approval'
    const title = key === keyFor(t.profile) ? 'Main chat' : t.title || 'Side chat'
    requests.push({ bot, sid: t.sid, title, approval })
  }
  return { requests, working: working.size, deadline }
}

function BotFooter() {
  const host = useHQ((s) => s.host)
  const status = useHQ((s) => s.status)
  const bots = useHQ((s) => s.bots)
  const threads = useHQ(threadMeta)
  const [tick, refresh] = useState(0)
  const cards = useHQ((s) => s.chatCards)
  const { requests, working, deadline } = useMemo(
    () => chatActivity(bots, threads, cards, Date.now()),
    [bots, threads, cards, tick],
  )
  useEffect(() => {
    if (!Number.isFinite(deadline)) return
    const timer = setTimeout(() => refresh((n) => n + 1), Math.min(2_000_000_000, deadline - Date.now() + 1))
    return () => clearTimeout(timer)
  }, [deadline, tick])
  const gateway = host?.gatewayName || uiText(thisComputer(host?.platform))
  const mac = host?.platform === 'darwin'
  const Icon = status === 'offline' ? CloudOff : isRemote(host) ? Server : Laptop
  const summary =
    status === 'offline'
      ? 'Offline'
      : status === 'connecting'
        ? 'Connecting…'
        : working
          ? working + ' working'
          : uiText('Connected')
  const [menu, show] = useState<{ at: MenuPoint; trigger: HTMLElement; requests?: string }>()
  const close = () => {
    show(undefined)
    menu?.trigger.focus({ preventScroll: true })
  }
  // A settled request must never leave a menu targeting the previous chat.
  const signature = JSON.stringify(requests.map(({ bot, sid }) => [bot.id, sid]))
  useLayoutEffect(() => {
    if (menu?.requests && (menu.requests !== signature || status !== 'online')) close()
  }, [signature, status, menu])
  const account: Action[] = [
    { label: uiText("Profile"), icon: UserIcon, action: () => modal('profile') },
    { label: uiText("Gateways"), icon: navigationIcons.gateway, action: () => set({ gatewayOpen: true }) },
    ...(!isOpenClaw(host) ? [{ label: uiText("Connect apps"), icon: navigationIcons.apps, action: () => modal('apps') }] : []),
    { label: uiText("Settings"), leading: <navigationIcons.settings className="setting-mark" size={18} />, hint: '⌘ ,', action: () => settings(), divider: true },
    ...(canOpenAgent(host, 'settings')
      ? [{ label: uiText("Advanced Bot settings"), leading: <navigationIcons.advanced className="setting-mark" size={18} />, action: () => openAgent() }]
      : []),
    {
      label: uiText("Keyboard shortcuts"),
      icon: Keyboard,
      hint: '⌘ /',
      divider: true,
      action: () => modal('shortcuts'),
    },
    { label: uiText("About HQ Bot"), leading: <navigationIcons.about className="setting-mark" size={18} />, action: () => settings('About HQ Bot') },
  ]
  const accountMenu = {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': !!menu && !menu.requests,
    onClick: (e: MouseEvent<HTMLButtonElement>) =>
      show(menu && !menu.requests ? undefined : { at: anchor(e, true, mac), trigger: e.currentTarget }),
  }
  const connection = <small className={status === 'offline' ? 'sr-only' : undefined}>{summary}</small>
  const first = requests[0]
  const multiple = requests.length > 1
  const faces = [...new Set(requests.map((r) => r.bot))].slice(0, 3)
  return (
    <>
      {status === 'online' && first && (
        <button
          className="waiting-chats"
          aria-haspopup={multiple ? 'menu' : undefined}
          aria-expanded={multiple ? !!menu?.requests : undefined}
          onClick={(e) => {
            if (!multiple) void selectBot(first.bot.id, first.sid)
            else show(menu?.requests ? undefined : { at: anchor(e, true), trigger: e.currentTarget, requests: signature })
          }}
        >
          <span className="waiting-faces" aria-hidden="true">
            {faces.map((bot) => (
              <GroupFace key={bot.id} bot={bot} size={24} />
            ))}
          </span>
          {multiple ? (
            requests.length + ' chats need you'
          ) : (
            <span className="waiting-label">
              <span className="ellipsis">{first.bot.name}</span>
              {first.approval ? ' needs approval' : ' needs a reply'}
            </span>
          )}
          <ChevronRight size={16} />
        </button>
      )}
      <div className="gateway-row">
        {mac ? (
          <GatewaySwitcher className="gateway-menu" title={gateway + ' · ' + summary} above>
            <span className="sr-only">{uiText("Switch gateway,")} </span>
            <span className="gateway-dot" data-status={status} aria-hidden="true" />
            <span className="ellipsis">{gateway}</span>
            <ChevronsUpDown size={14} />
            {connection}
          </GatewaySwitcher>
        ) : (
          <button className="gateway-menu" title={gateway + ' · ' + summary} {...accountMenu}>
            <Icon size={17} />
            <span className="ellipsis">{gateway}</span>
            <ChevronDown size={14} />
            {connection}
            <span className="sr-only">{uiText("Account menu")}</span>
          </button>
        )}
        {status === 'offline' && (
          <button className="gateway-retry" onClick={() => void loadRoster('retry')}>
            {uiText("Reconnect")}
          </button>
        )}
        {mac && <Button plain icon={CircleUserRound} label={uiText("Account menu")} {...accountMenu} />}
      </div>
      {menu && (
        <Menu
          at={menu.at}
          trigger={menu.trigger}
          close={close}
          items={
            menu.requests
              ? requests.map(({ bot, sid, title, approval }) => ({
                  label: bot.name + ' · ' + title,
                  leading: <GroupFace bot={bot} size={26} />,
                  detail: approval ? 'Waiting for approval' : 'Waiting for a reply',
                  action: () => void selectBot(bot.id, sid),
                }))
              : account
          }
        />
      )}
    </>
  )
}
