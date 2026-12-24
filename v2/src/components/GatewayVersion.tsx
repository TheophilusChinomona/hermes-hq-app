import { useState } from 'react'
import { uiText } from '../shared/localization'
import type { GatewayVersion } from '../shared/gatewayVersions'
import { toast } from '../store'
import { useResource } from './ui'

/** Versions load beside the saved list. A slow or failed machine never holds up the others' rows. */
export function useGatewayVersions(enabled: boolean) {
  const [check, again] = useState(0)
  const versions = useResource(
    () => (enabled ? window.hq.call('gatewayVersions', { refresh: check > 0 }) : Promise.resolve(undefined)),
    [enabled, check],
    true,
  )
  return {
    shown: enabled,
    loading: versions.loading,
    error: versions.error,
    refresh: () => again((n) => n + 1),
    row: (id: string) => versions.value?.find((row) => row.id === id),
    update: (id: string) => window.hq.call('gatewayMaintenance', { id }).catch(toast),
  }
}

export function GatewayVersionLine({ row }: { row?: GatewayVersion }) {
  if (!row) return null
  const text = row.problem
    ? uiText(row.problem)
    : [
        row.version && uiText('Hermes %@').replace('%@', row.version),
        row.available && (row.target ? uiText('%@ available').replace('%@', row.target) : uiText('Update available')),
      ].filter(Boolean).join(' · ')
  return text ? <small>{text}</small> : null
}
