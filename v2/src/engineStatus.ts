import { useEffect, useState } from 'react'
import { uiText } from './shared/localization'
import { engineBlocked, type SpeechStatus } from './shared/engineStatus'
import { gatewayScope } from './sessionReads'
import { useHQ } from './store'

// What each gateway last said, so a menu opens with it. Nothing is saved.
const known = new Map<string, SpeechStatus>()

/** Undefined until the gateway has answered. A failed check refuses nothing: the call itself says what is wrong. */
export function useEngineStatus(profile: string, active = true) {
  const scope = useHQ((s) => gatewayScope(s.host, s.gatewayTabs?.id))
  const online = useHQ((s) => s.status === 'online')
  const key = JSON.stringify([scope, profile])
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!active || !online) return
    let open = true
    window.hq
      .call('speechStatus', { profile })
      .then((status) => {
        if (!open) return
        known.set(key, status)
        if (known.size > 64) known.delete(known.keys().next().value!)
        refresh((n) => n + 1)
      })
      .catch(() => {})
    return () => {
      open = false
    }
  }, [key, profile, active, online])
  return active ? known.get(key) : undefined
}
export const blockedReason = (engine: string, status: SpeechStatus | undefined) =>
  engineBlocked(engine, status, (key, reason) => uiText(key).replace('%@', () => reason ?? ''))
