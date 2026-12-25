import { macOrWindows } from '../shared/computer'
import { uiText } from '../shared/localization'
import { useState, type ReactNode } from 'react'
import { AppWindow, Cloud, Laptop, Plus, Server, SlidersHorizontal } from 'lucide-react'
import { openGateways } from '../native'
import { errorText } from '../shared/identity'
import type { GatewaySection } from '../shared/gateways'
import type { RemoteGatewayState } from '../shared/types'
import { set, toast, useHQ } from '../store'
import { isHermesCloud } from '../shared/browserSetup'
import { openGatewayDesktop } from './CloudPanel'
import { gatewayAddress, localGateway } from './Gateways'
import { anchor, Menu, menuGroups, useResource, type Action, type MenuPoint } from './ui'

async function switchGateway(id: string) {
  try {
    // Let the destination window keep its own Bot, session and draft.
    await window.hq.call('gatewayUse', { id })
  } catch (e) {
    const error = errorText(e)
    if (error.includes('Gateway change cancelled')) return
    if (!id) return toast(e)
    set({ gatewayOpen: { id, error } })
  }
}

function activity(group?: GatewaySection) {
  if (group?.sleeping) return 'Sleeping'
  if (group?.state === 'offline') return 'Offline'
  if (group?.state === 'connecting') return 'Connecting…'
  if (!group || group.state === 'closed') return
  if (group.bots.some((bot) => bot.attention)) return 'Needs you'
  const unread = group.bots.reduce((sum, bot) => sum + bot.unread, 0)
  if (unread) return unread + ' unread'
  if (group.bots.some((bot) => bot.working)) return 'Working'
}

export function gatewayChoices(
  list: RemoteGatewayState,
  groupsOrPlatform?: GatewaySection[] | string,
  platform?: string,
): Action[] {
  const groups = Array.isArray(groupsOrPlatform) ? groupsOrPlatform : undefined
  const hostPlatform = typeof groupsOrPlatform === 'string' ? groupsOrPlatform : platform
  const choices = [localGateway, ...list.gateways]
  return choices.map((gateway) => {
    const { id, name } = gateway
    const current = list.active === id
    const matches = choices.filter((other) => other.name.toLowerCase() === name.toLowerCase())
    let detail: string | undefined
    if (matches.length > 1 || name.length > 28) {
      detail = gatewayAddress(gateway, hostPlatform)
      // Two sign-ins can share a name and server. Keep numbering stable across reordering.
      const same = matches
        .filter((other) => gatewayAddress(other, hostPlatform) === detail)
        .map((other) => other.id)
        .sort()
      if (same.length > 1) detail = 'Account ' + (same.indexOf(id) + 1) + ' · ' + detail
    }
    return {
      label: name,
      detail,
      icon: id ? Server : Laptop,
      checked: current,
      choice: 'radio',
      hint: current ? undefined : activity(groups?.find((group) => group.id === id)),
      action: current ? undefined : () => void switchGateway(id),
    }
  })
}

function GatewayMenu({ at, close }: { at: MenuPoint; close: () => void }) {
  const platform = useHQ((s) => s.host?.platform)
  const locked = useHQ((s) => !!s.host?.readOnly)
  // Read saved names on every opening. Cached activity never dials a closed gateway.
  const list = useResource(async () => {
    const [saved, groups] = await Promise.all([
      window.hq.call('gatewayList', undefined),
      window.hq.call('gatewayDirectory', { refresh: false }).catch(() => undefined),
    ])
    const current = saved.gateways.find((gateway) => gateway.id === saved.active)
    return { choices: gatewayChoices(saved, groups, platform), hosted: macOrWindows(platform) && isHermesCloud(current?.base) }
  }, [platform])
  const items = list.loading
    ? [{ label: 'Loading gateways…', disabled: true }]
    : menuGroups(list.value?.choices ?? [{ label: 'Can’t load gateways', disabled: true }], [
        // In use and hosted by Nous: its own Desktop and agent page, one step from the gateway's name.
        ...(list.value?.hosted ? [
          ...(locked ? [] : [{ label: uiText('Open Hermes Desktop'), icon: AppWindow, action: () => void openGatewayDesktop() }]),
          { label: uiText('Manage Agent'), icon: SlidersHorizontal, action: () => set({ gatewayOpen: 'agent' }) },
        ] : []),
        { label: uiText("Add gateway"), icon: Plus, action: () => openGateways('add') },
        { label: 'Hermes Cloud', icon: Cloud, action: () => openGateways('cloud') },
        { label: uiText("Manage gateways"), icon: SlidersHorizontal, action: () => openGateways() },
      ])
  // Measure the complete menu at its trigger once the local directory arrives.
  return <Menu key={list.loading ? 'loading' : 'ready'} at={at} items={items} close={close} />
}

export function GatewaySwitcher({
  label,
  title = label,
  className,
  above,
  onOpen,
  children,
}: {
  label?: string
  title?: string
  className?: string
  above?: boolean
  onOpen?: () => HTMLElement | null
  children: ReactNode
}) {
  const [at, show] = useState<MenuPoint & { returnTo?: HTMLElement | null }>()
  function close() {
    show(undefined)
    ;(at?.returnTo ?? at?.trigger)?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        type="button"
        className={className}
        title={title}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(event) => {
          if (at) return close()
          const point = anchor(event, above)
          // More closes its popover and supplies the visible rail button for focus return.
          show({ ...point, returnTo: onOpen?.() })
        }}
      >
        {children}
      </button>
      {at && <GatewayMenu at={at} close={close} />}
    </>
  )
}
