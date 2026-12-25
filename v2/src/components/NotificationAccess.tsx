import { useEffect } from 'react'
import { uiText } from '../shared/localization'
import { toast } from '../store'
import { Row, Section, useResource } from './ui'

/** macOS can hold back alerts that are on in HQ. Read its answer again when the
 * person returns, since the change is made in System Settings. */
export function useNotificationAccess(active: boolean) {
  const access = useResource(
    async () => (active ? window.hq.call('notificationAccess', { action: 'status' }) : undefined),
    [active],
    true,
  )
  const { reload } = access
  useEffect(() => {
    if (!active) return
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [active, reload])
  return active && access.value?.status === 'denied' ? access.value : undefined
}

export function NotificationsBlocked({ app }: { app: string }) {
  return (
    <Section>
      <Row
        detail={uiText(
          'Turn on Allow Notifications there to get alerts when a reply is ready or a request needs you.',
        )}
        right={
          <button
            type="button"
            className="secondary"
            onClick={() => void window.hq.call('notificationAccess', { action: 'open' }).catch(toast)}
          >
            {uiText('Open System Settings')}
          </button>
        }
      >
        {uiText('Notifications are off for %@ in System Settings').replace('%@', () => app)}
      </Row>
    </Section>
  )
}
