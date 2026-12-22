import { uiText } from '../shared/localization'
import { colors, ColorDot, ProjectLook } from './SessionMarks'
import { projectKey } from '../shared/projectChats'
import { sessionOrderKey } from '../shared/sessionVisibility'
import { saveView } from './SessionView'
import { stringList } from '../shared/sync'
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { Archive, ArchiveRestore, Copy, Mail, MailOpen, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { Share } from './Details'
import { canOpenAgent, isRemote } from '../shared/availability'
import {
  moveListedChat,
  branchListedChat,
  changeSession,
  type SessionRow,
  type SideAction,
} from '../sessionActions'
import { lockedSession } from '../sessionChanges'
import { record, storedId } from '../shared/identity'
import { protectedChat, reviewStamp } from '../shared/sessionReview'
import type { Bot, HostInfo } from '../shared/types'
import { get,openAgent, pref, toast, useHQ } from '../store'
import { Dialog,Section,Row,useResource,Feedback,anchor, copy, Menu, type Action, type MenuPoint } from './ui'
import { botMuteActions } from './BotMute'
import { RenameChat } from './RenameChat'

export function sessionColorKey(profile: string, id: string, host?: HostInfo) {
  const engine = host?.engine === 'openclaw' ? 'claw' : 'hermes'
  const gateway = host?.gatewayId ?? 'local'
  return `${engine}:${gateway}:${profile}:${id}`
}
export function isLegacyColorUnambiguous(host?: HostInfo, botCount = 2) {
  return host?.engine !== 'openclaw' && botCount <= 1
}
export function resolveSessionColorKey(
  map: Record<string, unknown>,
  profile: string,
  id: string,
  host?: HostInfo,
  allowLegacy = false,
) {
  const scoped = sessionColorKey(profile, id, host)
  if (Object.hasOwn(map, scoped)) return scoped
  // Only fall back to legacy bare colors when unambiguous (single-bot Hermes).
  return allowLegacy && Object.hasOwn(map, id) ? id : scoped
}

type Target = {
  bot: Bot
  row: SessionRow
  at: MenuPoint
  trigger: HTMLElement
  shortcut: Action
  archived: boolean
  order: string[]
  project?: { done: Action; pin?: Action }
}
type PendingTarget = Pick<Target, 'at' | 'trigger' | 'project'> & { message: string }
function MoveProject({target,close}:{target:Target;close:()=>void}){
 const {bot,row}=target
 const [busy,wait]=useState(false)
 const list=useResource(()=>window.hq.rpc(bot.id,'projects.list',{}),[bot.id])
 const projects=list.value?.projects.filter(p=>!p.archived&&p.primary_path)
 return <Dialog label={uiText("Move to project")} header onClose={()=>{if(!busy)close()}}>
 <Section title={row.title||uiText("Untitled chat")}>
 <Feedback {...list}/>
 {projects?.map(p=><Row key={p.id} leading={<ProjectLook id={projectKey(p, bot.id)} />} detail={p.primary_path} action={busy?undefined:()=>{
   wait(true)
   void moveListedChat(bot.id,row,{id:p.id,name:p.name,path:p.primary_path!}).then(close).catch(e=>{toast(e);wait(false)})
 }}>{p.name}</Row>)}
 {projects&&!projects.length&&<Row>No active projects with working folders for @{bot.id}.</Row>}
 </Section>
 </Dialog>
}
export function useChatMenu(perform?: (row: SessionRow, action: SideAction) => Promise<boolean>) {
  const [selection, set] = useState<Target | PendingTarget>()
  const target = selection && 'row' in selection ? selection : undefined
  const [share, review] = useState<Target>()
  const [move,chooseProject]=useState<Target>()
  const [rename, edit] = useState<Target>()
  const host = useHQ((s) => s.host)
  const online = useHQ((s) => s.status === 'online')
  const gatewayKey = useHQ((s) =>
    JSON.stringify([
      s.gatewayTabs?.id,
      s.host?.gatewayId,
      s.host?.engine,
      s.host?.favoriteAccountDigest,
      s.host?.account?.provider,
      s.host?.account?.user,
    ]),
  )
  const gatewayRef = useRef(gatewayKey)
  gatewayRef.current = gatewayKey
  useLayoutEffect(() => {
    set(undefined)
    review(undefined)
    chooseProject(undefined)
    edit(undefined)
  }, [gatewayKey, host?.readOnly])
  useLayoutEffect(() => {
    if (!online) {
      review(undefined)
      chooseProject(undefined)
      edit(undefined)
    }
  }, [online])
  function open(
    e: MouseEvent<HTMLElement>,
    bot: Bot,
    row: SessionRow | (() => Promise<SessionRow>),
    shortcut: Action,
    archived = false,
    order: string[] = [],
    project?: Target['project'],
  ) {
    e.preventDefault()
    e.stopPropagation()
    const at = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : anchor(e, false, true)
    if (at.trigger && at.trigger === selection?.trigger) return set(undefined)
    const entry = { at, bot, shortcut, archived, order, project, trigger: e.currentTarget }
    if (typeof row !== 'function') return set({ ...entry, row })
    // Some project trees omit the message count needed for a reviewed mutation.
    // Only the currently open menu may receive the resolved session.
    const openedGateway = gatewayRef.current
    const pending = { ...entry, message: 'Checking chat…' }
    set(pending)
    void row().then(
      (result) =>
        set((current) =>
          current === pending && gatewayRef.current === openedGateway ? { ...entry, row: result } : current,
        ),
      () =>
        set((current) =>
          current === pending && gatewayRef.current === openedGateway
            ? { ...entry, message: 'Chat unavailable. Refresh the project.' }
            : current,
        ),
    )
  }
  function actions({ bot, row, shortcut, archived, order, project }: Target) {
    const sid = storedId(row)!
    const disabled = !!(
      host?.readOnly ||
      !online ||
      row.running ||
      lockedSession(bot.id, sid) ||
      protectedChat(row)
    )
    const run = (action: SideAction) => () =>
      void (perform ? perform(row, action) : changeSession(bot.id, row, action).catch(toast))
    const identifiers: Action[] = [
      ...(host?.engine === 'openclaw' &&
      sid.startsWith('agent:' + bot.id + ':') &&
      canOpenAgent(host, 'system', 'sessionWorkspace/' + sid)
        ? [{
            divider: true,
            label: uiText("Session workspace…"),
            disabled: !online,
            action: () => openAgent('system', 'sessionWorkspace/' + sid, bot.id),
          }]
        : []),
      { divider: true, label: uiText("Copy chat ID"), icon: Copy, action: () => void copy(sid) },
    ]
    if (archived)
      return [
        { label: uiText("Restore chat"), icon: ArchiveRestore, disabled, action: run('restore') },
        ...identifiers,
      ]
    const items: Action[] = [
      ...(project ? [project.done] : []),
      project?.pin ?? {
        label: row.pinned ? uiText("Unpin chat") : uiText("Pin chat"),
        icon: row.pinned ? PinOff : Pin,
        disabled,
        action: run(row.pinned ? 'unpin' : 'pin'),
      },
      {
        label: row.unread ? uiText("Mark as read") : uiText("Mark as unread"),
        icon: row.unread ? MailOpen : Mail,
        disabled,
        action: run(row.unread ? 'read' : 'unread'),
      },
    ]
    items.push(...botMuteActions(bot, true))
    items.push({ label: uiText("Rename chat"), icon: Pencil, disabled, action: () => edit(target) })
    if (host?.engine !== 'openclaw') {
      items.push(
        { label: uiText("Branch chat"), disabled, action: () => void branchListedChat(bot.id, row).catch(toast) },
        {
          label: uiText("Share or export chat…"),
          disabled: !online || row.running || protectedChat(row),
          action: () => review(target),
        },
      )
    }
    items.push({ ...shortcut, divider: true })
    if (host?.engine !== 'openclaw') {
      items.push({ label: uiText("Move to project…"), disabled, action: () => chooseProject(target) })
      if (!isRemote(host))
        items.push({
          label: uiText("Move to project folder…"),
          disabled,
          action: () => void moveListedChat(bot.id, row).catch(toast),
        })
      if (row.git_branch)
        identifiers.push({ label: uiText("Copy branch name"), icon: Copy, action: () => void copy(row.git_branch!) })
    }
    const index = order.indexOf(sessionOrderKey(bot.id, row.id))
    if (index >= 0 && order.length > 1) {
      for (const step of [-1, 1]) {
        const dest = index + step
        items.push({
          label: step < 0 ? uiText("Move up") : uiText("Move down"),
          disabled: dest < 0 || dest >= order.length,
          action: () => {
            const next = order.slice()
            next.splice(dest, 0, ...next.splice(index, 1))
            const previous = stringList(get().prefs.sessionPrefs.chatOrder, 5000)
            saveView({ chatOrder: [...new Set([...next, ...previous])], sortBy: 'manual' })
          },
        })
      }
    }
    const colorKey = sessionColorKey(bot.id, row.id, host)
    const allowLegacy = isLegacyColorUnambiguous(host, get().bots.length)
    items.push({
      label: uiText("Color"),
      sub: [...colors, 'No color'].map((label, i) => ({
        label,
        leading: <ColorDot value={i} />,
        choice: 'radio' as const,
        checked: (() => {
          const map = record(get().prefs.sessionPrefs.colors)
          const value = map[resolveSessionColorKey(map, bot.id, row.id, host, allowLegacy)]
          return (typeof value === 'number' && colors[value] ? value : colors.length) === i
        })(),
        action: () => {
          const p = get().prefs.sessionPrefs
          const next = { ...record(p.colors) }
          if (i === colors.length) {
            if (allowLegacy && Object.hasOwn(next, row.id)) next[colorKey] = colors.length
            else delete next[colorKey]
          } else next[colorKey] = i
          pref({ sessionPrefs: { ...p, colors: next } })
        },
      })),
    })
    items.push(...identifiers, {
      divider: true,
      label: uiText("Archive chat"),
      icon: Archive,
      disabled,
      action: run('archive'),
    })
    if (host?.engine !== 'openclaw')
      items.push({
        label: uiText("Delete chat"),
        icon: Trash2,
        disabled,
        danger: true,
        divider: true,
        action: run('delete'),
      })
    return items
  }
  const id = storedId(rename?.row)
  const permissionKey = gatewayKey + ':' + String(!!host?.readOnly)
  const view =
    move && !host?.readOnly && online ? (
      <MoveProject key={permissionKey + ':' + move.bot.id + ':' + (storedId(move.row) ?? '')} target={move} close={() => chooseProject(undefined)} />
    ) : share && online ? (
      <Share key={permissionKey + ':' + share.bot.id + ':' + (storedId(share.row) ?? '')} bot={share.bot} row={share.row} close={() => review(undefined)} />
    ) : rename && id && !host?.readOnly && online ? (
      <RenameChat
        key={permissionKey + ':' + rename.bot.id + ':' + id}
        t={{ profile: rename.bot.id, sid: id, requested: id, title: rename.row.title }}
        listed={reviewStamp(rename.row)}
        close={() => edit(undefined)}
      />
    ) : selection && 'message' in selection ? (
      <Menu key={permissionKey + ':checking-chat'} at={selection.at} trigger={selection.trigger} close={() => set(undefined)} items={[
        ...(selection.project ? [selection.project.done] : []),
        ...(selection.project?.pin ? [selection.project.pin] : []),
        { label: selection.message, disabled: true },
      ]}/>
    ) : (
      target && (
        <Menu key={permissionKey + ':menu'} at={target.at} items={actions(target)} trigger={target.trigger} close={() => set(undefined)} />
      )
    )
  return { open, view }
}
