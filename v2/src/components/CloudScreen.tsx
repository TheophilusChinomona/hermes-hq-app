import { macOrWindows } from '../shared/computer'
import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { fill } from '../shared/modelFallback'
import { openGateways } from '../native'
import { modal, useHQ } from '../store'

/** Whether the screen failed to open because this Hermes Cloud agent's size has none. */
export function useCloudScreen(profile: string, failed: boolean) {
  const cloud = useHQ((s) => !!s.host?.cloudAgent)
  const [small, set] = useState(false)
  useEffect(() => {
    set(false)
    if (!cloud || !failed) return
    let active = true
    // The failure is already on screen. This only replaces it with the exact reason.
    void window.hq.rpc(profile, 'display.status', {}).then(
      (status) => active && set(status.supported !== false && status.installed === false),
      () => {},
    )
    return () => {
      active = false
    }
  }, [profile, cloud, failed])
  return small
}

export function CloudScreen({ name }: { name: string }) {
  const desktop = useHQ((s) => macOrWindows(s.host?.platform))
  return (
    <>
      <strong>{uiText('Screen Isn’t Included')}</strong>
      <p>
        {fill(
          'Hermes Cloud includes Screen on agents with 8 GB of memory or more. %@’s agent is smaller, so it can’t be added there.',
          name,
        )}
      </p>
      {desktop && (
        <button
          className="secondary"
          onClick={() => {
            openGateways('cloud-agent')
            modal()
          }}
        >
          {uiText('Agent Size…')}
        </button>
      )}
    </>
  )
}
