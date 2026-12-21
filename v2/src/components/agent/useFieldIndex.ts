import { useEffect, useState } from 'react'
import type { FieldInfo } from '../../shared/settingsIndex'
import { useGatewayScope } from '../sessionDirectory'

// Read once per search surface and target, never once per keystroke.
export function useFieldIndex(profile: string, enabled: boolean) {
  const scope = useGatewayScope()
  const [index, setIndex] = useState<{ scope: string; profile: string; fields: FieldInfo[] }>()
  const fields = index?.scope === scope && index.profile === profile ? index.fields : undefined
  useEffect(() => {
    if (!enabled || fields) return
    let current = true
    const timer = setTimeout(() => {
      void window.hq.call('settingsIndex', { profile }).then(fields => {
        if (current) setIndex({ scope, profile, fields })
      }).catch(() => {}) // Keep the built-in catalog and manual search available offline.
    }, 180)
    return () => { current = false; clearTimeout(timer) }
  }, [enabled, scope, profile, fields])
  return fields
}

