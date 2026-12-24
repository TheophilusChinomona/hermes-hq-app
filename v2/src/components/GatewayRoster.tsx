import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, MoreHorizontal, Server } from 'lucide-react'
import { pref, set, toast, useHQ } from '../store'
import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import { Button, anchor, Menu, useResource, type MenuPoint } from './ui'
import { LinkedFace } from './LinkedBots'
import { errorText } from '../shared/identity'
import { moveGateway } from '../shared/rosterView'

// The shared strip owns the opt-in and the gateway labels. Rows only navigate
// to the owning window. Messages, editors and permissions stay there.
export function GatewayRoster() {
  const enabled = useHQ(
    (s) => s.gatewayTabs?.enabled && (!s.prefs.botVisibility || s.prefs.botVisibility === 'all'),
  )
  return enabled ? <OtherGateways /> : null
}

function OtherGateways() {
  const shared = useHQ((s) => s.gatewayTabs)!
  const [folded, fold] = useState<string[]>([])
  const [menu, show] = useState<{ id: string; at: MenuPoint }>()
  const order = useHQ((s) => (Array.isArray(s.prefs.gatewayOrder) ? s.prefs.gatewayOrder : empty))
  const names = shared.gateways.filter((g) => g.id !== shared.id)
  const ids = JSON.stringify(names.map((g) => g.id))
  const result = useResource(
    async () => (windowHidden() ? [] : window.hq.call('gatewayDirectory', { refresh: false })),
    [ids],
    true,
  )
  useEffect(() => {
    const refresh = () => {
      if (!windowHidden() && document.hasFocus()) result.reload()
    }
    const timer = setInterval(refresh, 25_000)
    const stop = window.hq.listen((event) => {
      if (event.kind === 'gatewayRosterChanged' && !windowHidden()) result.reload()
    })
    window.addEventListener('focus', refresh)
    onVisibilityChange(refresh)
    return () => {
      stop()
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      offVisibilityChange(refresh)
    }
  }, [result.reload])
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
  names.sort((a, b) => rank(a.id) - rank(b.id))
  const move = (i: number, by: number) => {
    pref({ gatewayOrder: moveGateway(order, names.map((g) => g.id), i, i + by) })
  }
  async function open(id: string, profile?: string, sid?: string) {
    try {
      await window.hq.call('gatewayUse', { id, profile, sid })
    } catch (error) {
      if (!errorText(error).includes('Gateway change cancelled')) toast(error)
    }
  }
  return (
    <>
      {names.map(({ id, name }, i) => {
        const group = result.value?.find((g) => g.id === id)
        const collapsed = folded.includes(id)
        const status = group?.sleeping
          ? 'Sleeping'
          : group?.state === 'offline' || result.error
            ? 'Offline'
            : group?.state === 'connecting' || !group
              ? 'Connecting…'
              : ''
        const focus = () => (group?.sleeping ? set({ gatewayOpen: 'cloud' }) : void open(id))
        return (
          <section key={id} className="bot-group" aria-label={name + ' Bots'}>
            <div className="group-title">
              <button
                aria-expanded={!collapsed}
                onClick={() => fold(collapsed ? folded.filter((v) => v !== id) : [...folded, id])}
              >
                <span className="ellipsis">{name}</span>
                {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} className="on-hover" />}
              </button>
              <Button
                plain
                icon={MoreHorizontal}
                label={name + ' gateway actions'}
                aria-haspopup="menu"
                className="on-hover"
                onClick={(e) => show({ id, at: anchor(e) })}
              />
            </div>
            {menu?.id === id && (
              <Menu
                at={menu.at}
                close={() => show(undefined)}
                items={[
                  {
                    label: group?.sleeping ? 'Manage in Hermes Cloud' : 'Focus gateway',
                    icon: Server,
                    action: focus,
                  },
                  { label: uiText("Refresh gateways"), action: result.reload },
                  { label: uiText("Move up"), icon: ArrowUp, disabled: i === 0, action: () => move(i, -1) },
                  {
                    label: uiText("Move down"),
                    icon: ArrowDown,
                    disabled: i === names.length - 1,
                    action: () => move(i, 1),
                  },
                ]}
              />
            )}
            {!collapsed &&
              (status || !group?.bots.length ? (
                <button className="side-create" onClick={focus}>
                  {status || 'Open gateway'}
                </button>
              ) : (
                group.bots.map((bot) => (
                  <div className="bot-entry" key={bot.profile}>
                    <button
                      className="bot-button"
                      onClick={() => void open(id, bot.profile, bot.attention)}
                      aria-label={[
                        bot.name,
                        name,
                        bot.attention ? 'Needs you' : '',
                        bot.unread ? bot.unread + ' unread' : '',
                        bot.working ? 'Working' : '',
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    >
                      <span className="bot-portrait">
                        <LinkedFace bot={bot} size={40} />
                      </span>
                      <span className="bot-text">
                        <span className="bot-name">{bot.name}</span>
                        <small>
                          {bot.attention
                            ? uiText("Needs you")
                            : bot.working
                              ? uiText("Working")
                              : bot.unread
                                ? bot.unread + ' unread'
                                : group.engine === 'openclaw'
                                  ? 'OpenClaw'
                                  : name}
                        </small>
                      </span>
                    </button>
                  </div>
                ))
              ))}
          </section>
        )
      })}
    </>
  )
}

const empty: string[] = []
