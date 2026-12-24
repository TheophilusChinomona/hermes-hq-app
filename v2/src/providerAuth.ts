import { useEffect, useSyncExternalStore } from 'react'
import { errorText } from './shared/identity'
import { uiText } from './shared/localization'
import { alertsOn } from './shared/notifications'
import {
  applyProviderAuth, emptyProviderAuth, hydrateProviderAuth, type ProviderAuth, type ProviderAuthState,
} from './shared/providerAuth'
import { get, useHQ } from './store'

type Slot = { state: ProviderAuthState; read?: Promise<void>; known?: boolean; missing?: boolean }
const slots = new Map<string, Slot>()
const listeners = new Set<() => void>()
const slotFor = (profile: string) => {
  let slot = slots.get(profile)
  if (!slot) slots.set(profile, slot = { state: emptyProviderAuth })
  return slot
}
const publish = () => { for (const notify of listeners) notify() }
const subscribe = (notify: () => void) => {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}
const event = (auth: ProviderAuth) => 'provider-auth:' + auth.provider

function apply(profile: string, value: unknown) {
  const slot = slotFor(profile)
  const change = applyProviderAuth(slot.state, value)
  slot.state = change.state
  publish()
  const { bots, prefs } = get()
  if (change.recovered) {
    void window.hq.call('clearNotices', { profile, category: 'errors', eventId: event(change.recovered) }).catch(() => {})
  } else if (change.expired && alertsOn(prefs, profile, 'errors')) {
    void window.hq.call('notify', {
      profile,
      category: 'errors',
      eventId: event(change.expired),
      occurrence: String(change.expired.checked_at),
      page: 'providers',
      title: bots.find((bot) => bot.id === profile)?.name || profile,
      detail: uiText('Your %@ sign-in expired. Sign in again to keep using it.').replace('%@', () => change.expired!.name),
    }).catch(() => {})
  }
}

/** This read also starts Hermes' own checks: no event arrives before it. An
 * older gateway has no such method and stays quiet until it reconnects. */
export function readProviderAuth(profile: string) {
  const slot = slotFor(profile)
  if (slot.missing || get().host?.engine === 'openclaw') return Promise.resolve()
  return slot.read ??= (async () => {
    const since = slot.state.checked
    try {
      const result = await window.hq.rpc(profile, 'provider.auth.status', {})
      if (slots.get(profile) !== slot) return
      slot.known = true
      slot.state = hydrateProviderAuth(slot.state, result?.providers, since)
      publish()
    } catch (e) {
      slot.missing = /-32601|unknown method|method not found|no such method/i.test(errorText(e))
    } finally {
      slot.read = undefined
    }
  })()
}

export async function refreshProviderAuth(profile: string, provider: string) {
  const { health } = await window.hq.rpc(profile, 'provider.auth.refresh', { provider })
  apply(profile, health)
}

export function useProviderAuth(profile: string) {
  const online = useHQ((s) => s.status === 'online')
  useEffect(() => {
    if (online && !slotFor(profile).known) void readProviderAuth(profile)
  }, [profile, online])
  return useSyncExternalStore(subscribe, () => slotFor(profile).state).entries
}

export function useProviderAuthEvents() {
  useEffect(() => {
    const forget = () => {
      slots.clear()
      publish()
    }
    let gateway = get().host?.gatewayId
    const unsubscribe = useHQ.subscribe((state) => {
      if (state.host?.gatewayId === gateway) return
      gateway = state.host?.gatewayId
      forget()
    })
    const off = window.hq.listen((ev) => {
      if (ev.kind === 'providerAuth') apply(ev.profile, ev.auth)
      else if (ev.kind === 'connection' && ev.state === 'online') {
        slotFor(ev.profile).missing = false
        void readProviderAuth(ev.profile)
      }
    })
    return () => {
      off()
      unsubscribe()
      forget()
    }
  }, [])
}
