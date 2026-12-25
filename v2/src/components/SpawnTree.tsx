import { uiText } from '../shared/localization'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, MessageSquare, RefreshCw } from 'lucide-react'
import { offVisibilityChange, onVisibilityChange, windowHidden } from '../windowVisibility'
import { spawnRows } from '../shared/gatewayTools'
import { ownerTitle, runtime, wakesTree } from '../shared/spawnTree'
import { errorText } from '../shared/identity'
import type { Bot } from '../shared/types'
import { selectBot, useHQ } from '../store'
import { shortcutRows } from '../sessionPage'
import { threadMeta } from '../threadViews'
import { collect, fetchSessionsPage, useGatewayScope } from './sessionDirectory'
import { unsupported, watchActivity } from './activityReads'
import { Button, copy, keyboardContext, Menu, Row, Section, Select, Spinner, useResource, type MenuPoint } from './ui'
import { Face } from './Face'

type Snapshot = {
  rows: ReturnType<typeof spawnRows>
  paused?: boolean
  error?: string
  older?: boolean
}

function BotTree({ bot, snapshot, scope }: { bot: Bot; snapshot: Snapshot; scope: string }) {
  const { rows, paused, error } = snapshot
  const threads = useHQ(threadMeta)
  const chats = useMemo(() => {
    const map = new Map<string, typeof rows>()
    for (const item of rows) {
      const group = map.get(item.owner) ?? []
      group.push(item)
      map.set(item.owner, group)
    }
    return map
  }, [rows])
  const owners = [...chats.keys()].filter(Boolean).sort()
  const titles = useResource(async signal => {
    if (!owners.length) return []
    const [page, live] = await Promise.all([
      fetchSessionsPage(scope, bot.id, 'stored', { includeRuns: true, signal }).catch(() => undefined),
      fetchSessionsPage(scope, bot.id, 'live', { signal }).catch(() => undefined),
    ])
    const listed = [...(page?.sessions ?? []), ...(live?.sessions ?? [])]
    const extra = page ? await shortcutRows(bot.id, owners, listed, page.next_cursor, signal) : []
    return [...listed, ...extra]
  }, [scope, bot.id, JSON.stringify(owners)])
  const [now, tick] = useState(Date.now)
  const [menu, show] = useState<MenuPoint & { goal: string; open?: () => void }>()
  useEffect(() => {
    if (!rows.length) return
    const timer = setInterval(() => { if (!windowHidden()) tick(Date.now()) }, 1000)
    return () => clearInterval(timer)
  }, [!!rows.length])
  return <>
    <Row leading={<Face bot={bot} size={24} />} detail={error ||
      [paused && 'Delegation paused', rows.length ? rows.length + ' active' : 'No active helpers'].filter(Boolean).join(' · ')}>
      {bot.name}
    </Row>
    {[...chats].map(([owner, items]) => {
      const open = owner ? () => void selectBot(bot.id, owner === bot.session ? undefined : owner) : undefined
      return <div key={owner}>
        <Row action={open}>{ownerTitle(bot.id, owner, Object.values(threads), titles.value ?? [])}</Row>
        {items.map(({ row, depth }) => (
          <div key={row.subagent_id} style={{ paddingInlineStart: 12 + Math.min(4, depth) * 14 }}
            tabIndex={!open && row.goal ? 0 : undefined} onKeyDown={keyboardContext} onContextMenu={e => {
              if (!open && !row.goal) return
              e.preventDefault()
              show({ x: e.clientX, y: e.clientY, trigger: e.currentTarget.querySelector('button') ?? e.currentTarget, goal: row.goal ?? '', open })
            }}>
            <Row action={open} detail={[
              row.status || 'Running', runtime(row.started_at, now), row.model,
              row.tool_count != null && row.tool_count + (row.tool_count === 1 ? ' tool' : ' tools'),
            ].filter(Boolean).join(' · ')}>
              {depth > 0 ? '↳ ' : ''}{row.goal || 'Delegated task'}
            </Row>
          </div>
        ))}
      </div>
    })}
    {menu && <Menu at={menu} close={() => show(undefined)} items={[
      ...(menu.open ? [{ label: uiText("Open Chat"), icon: MessageSquare, action: menu.open }] : []),
      ...(menu.goal ? [{ label: uiText("Copy Task"), icon: Copy, action: () => void copy(menu.goal) }] : []),
    ]} />}
  </>
}

export function SpawnTree() {
  const scope = useGatewayScope()
  const roster = useHQ(s => s.bots)
  const bots = useMemo(() => roster.filter(b => !b.hidden && !b.members), [roster])
  const [selected, choose] = useState('')
  const filter = bots.some(b => b.id === selected) ? selected : ''
  const profiles = bots.filter(b => !filter || b.id === filter).map(b => b.id)
  const [tree, show] = useState<Map<string, Snapshot>>()
  const refresh = useRef<() => void>(undefined)
  useEffect(() => {
    show(undefined)
    const controller = new AbortController()
    const { signal } = controller
    const watcher = watchActivity(() => !windowHidden(), async () => {
      const { results } = await collect(profiles, async (profile): Promise<Snapshot> => {
        try {
          const status = await window.hq.rpc(profile, 'delegation.status', {})
          if (!Array.isArray(status.active)) throw Error('Active helpers are not supported.')
          return { rows: spawnRows(status.active), paused: status.paused }
        } catch (e) {
          if (unsupported(e)) return { rows: [], older: true, error: 'Update this gateway to use Spawn Tree.' }
          return { rows: [], error: errorText(e) }
        }
      }, signal)
      return results
    }, results => {
      show(previous => new Map([...results].map(([profile, value]) => {
        const old = previous?.get(profile)
        return [profile, value.error && !value.older && old?.rows.length ?
          { ...old, error: 'Couldn’t refresh. Showing the last list. ' + value.error } : value]
      })))
      const snapshots = [...results.values()]
      if (snapshots.every(s => s.older)) return
      if (snapshots.some(s => s.rows.length)) return 3000
      return snapshots.some(s => s.error) ? 10000 : 30000
    }, () => true)
    refresh.current = watcher.refresh
    const stop = window.hq.listen(event => {
      if (wakesTree(event, profiles) || event.kind === 'awake') watcher.refresh()
    })
    onVisibilityChange(watcher.refresh)
    return () => {
      controller.abort()
      watcher.stop()
      stop()
      offVisibilityChange(watcher.refresh)
    }
  }, [scope, JSON.stringify(profiles)])
  return <>
    <Row right={<Select label={uiText("Monitor Bots")} value={filter} change={choose}
      options={[['', uiText("All Bots")], ...bots.map(b => [b.id, b.name] as [string, string])]} />}>{uiText("Monitor Bots")}</Row>
    <Section title={uiText("Active helpers")} action={
      <Button plain data-page-refresh label={uiText("Refresh tree")} icon={RefreshCw} onClick={() => refresh.current?.()} />
    }>
      {!tree && <Spinner />}
      {!profiles.length && <Row>{uiText("No Bots to monitor.")}</Row>}
      {bots.map(bot => {
        const snapshot = tree?.get(bot.id)
        return snapshot && profiles.includes(bot.id) && <BotTree key={bot.id} bot={bot} snapshot={snapshot} scope={scope} />
      })}
    </Section>
  </>
}
