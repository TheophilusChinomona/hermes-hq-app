import { colors, ColorDot, ProjectLook } from './SessionMarks'
import { projectKey } from '../shared/projectChats'
import { sessionOrderKey } from '../shared/sessionVisibility'
import { saveView } from './SessionView'
import { stringList } from '../shared/sync'
import { useState, type MouseEvent } from 'react'
import { Archive, ArchiveRestore, Copy, Mail, MailOpen, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { Share } from './Details'
import { isRemote } from '../shared/availability'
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
import type { Bot } from '../shared/types'
import { get,openAgent, pref, toast, useHQ } from '../store'
import { Dialog,Section,Row,useResource,Feedback,anchor, copy, Menu, type Action, type MenuPoint } from './ui'
import { botMuteActions } from './BotMute'
import { RenameChat } from './RenameChat'

type Target = {
  bot: Bot
  row: SessionRow
  at: MenuPoint
  trigger: HTMLElement
  shortcut: Action
  archived: boolean
  order: string[]
}
function MoveProject({target,close}:{target:Target;close:()=>void}){
 const {bot,row}=target
 const [busy,wait]=useState(false)
 const list=useResource(()=>window.hq.rpc(bot.id,'projects.list',{}),[bot.id])
 const projects=list.value?.projects.filter(p=>!p.archived&&p.primary_path)
 return <Dialog label="Move to project" header onClose={()=>{if(!busy)close()}}>
 <Section title={row.title||'Untitled chat'}>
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
  const [target, set] = useState<Target>()
  const [share, review] = useState<Target>()
  const [move,chooseProject]=useState<Target>()
  const [rename, edit] = useState<Target>()
  const host = useHQ((s) => s.host)
  const online = useHQ((s) => s.status === 'online')
  function open(
    e: MouseEvent<HTMLElement>,
    bot: Bot,
    row: SessionRow,
    shortcut: Action,
    archived = false,
    order: string[] = [],
  ) {
    e.preventDefault()
    e.stopPropagation()
    const at = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : anchor(e, false, true)
    set(at.trigger && at.trigger === target?.trigger ? undefined : { at, bot, row, shortcut, archived, order, trigger: e.currentTarget })
  }
  function actions({ bot, row, shortcut, archived, order }: Target) {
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
      ...(host?.engine==='openclaw' && sid.startsWith('agent:'+bot.id+':') ? [{
        divider:true,label:'Session workspace…',disabled:!online,
        action:()=>openAgent('system','sessionWorkspace/'+sid,bot.id),
      }] : []),
      { divider: true, label: 'Copy chat ID', icon: Copy, action: () => void copy(sid) },
    ]
    if (archived)
      return [
        { label: 'Restore chat', icon: ArchiveRestore, disabled, action: run('restore') },
        ...identifiers,
      ]
    const items: Action[] = [
      {
        label: row.pinned ? 'Unpin chat' : 'Pin chat',
        icon: row.pinned ? PinOff : Pin,
        disabled,
        action: run(row.pinned ? 'unpin' : 'pin'),
      },
      {
        label: row.unread ? 'Mark as read' : 'Mark as unread',
        icon: row.unread ? MailOpen : Mail,
        disabled,
        action: run(row.unread ? 'read' : 'unread'),
      },
    ]
    items.push(...botMuteActions(bot, true))
    items.push({ label: 'Rename chat', icon: Pencil, disabled, action: () => edit(target) })
    if (host?.engine !== 'openclaw') {
      items.push(
        { label: 'Branch chat', disabled, action: () => void branchListedChat(bot.id, row).catch(toast) },
        {
          label: 'Share or export chat…',
          disabled: !online || row.running || protectedChat(row),
          action: () => review(target),
        },
      )
    }
    items.push({ ...shortcut, divider: true })
    if (host?.engine !== 'openclaw') {
      items.push({ label: 'Move to project…', disabled, action: () => chooseProject(target) })
      if (!isRemote(host))
        items.push({
          label: 'Move to project folder…',
          disabled,
          action: () => void moveListedChat(bot.id, row).catch(toast),
        })
      if (row.git_branch)
        identifiers.push({ label: 'Copy branch name', icon: Copy, action: () => void copy(row.git_branch!) })
    }
    const index = order.indexOf(sessionOrderKey(bot.id, row.id))
    if (index >= 0 && order.length > 1) {
      for (const step of [-1, 1]) {
        const dest = index + step
        items.push({
          label: step < 0 ? 'Move up' : 'Move down',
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
    items.push({
      label: 'Color',
      sub: [...colors, 'No color'].map((label, i) => ({
        label,
        leading: <ColorDot value={i} />,
        choice: 'radio' as const,
        checked: (record(get().prefs.sessionPrefs.colors)[row.id] ?? colors.length) === i,
        action: () => {
          const p = get().prefs.sessionPrefs
          const next = { ...record(p.colors) }
          if (i === colors.length) delete next[row.id]
          else next[row.id] = i
          pref({ sessionPrefs: { ...p, colors: next } })
        },
      })),
    })
    items.push(...identifiers, {
      divider: true,
      label: 'Archive chat',
      icon: Archive,
      disabled,
      action: run('archive'),
    })
    if (host?.engine !== 'openclaw')
      items.push({
        label: 'Delete chat',
        icon: Trash2,
        disabled,
        danger: true,
        divider: true,
        action: run('delete'),
      })
    return items
  }
  const id = storedId(rename?.row)
  const view = move?<MoveProject target={move} close={()=>chooseProject(undefined)}/>:share ? (
    <Share bot={share.bot} row={share.row} close={() => review(undefined)} />
  ) : rename && id ? (
    <RenameChat
      t={{ profile: rename.bot.id, sid: id, requested: id, title: rename.row.title }}
      listed={reviewStamp(rename.row)}
      close={() => edit(undefined)}
    />
  ) : (
    target && (
      <Menu at={target.at} items={actions(target)} trigger={target.trigger} close={() => set(undefined)} />
    )
  )
  return { open, view }
}
