import { platformDown, platformName, platformUp, platformWords } from '../../shared/gatewayStatus'
import { normalVersion } from '../../shared/hermesUpdate'
import { uiText } from '../../shared/localization'
import { canOpenAgent } from '../../shared/availability'
import { useHQ } from '../../store'
import { Row, Section, Spinner, useResource } from '../ui'

/** Whether Hermes is up, how busy it is, and each messaging app. A failing app opens Messaging, where it is fixed. */
export function GatewayStatus({ tick, open, logs }: { tick: number; open: () => void; logs: () => void }) {
  const status = useResource(() => window.hq.call('gatewayStatus', undefined), [tick], true)
  const messaging = useHQ((s) => canOpenAgent(s.host, 'channels'))
  const value = status.value
  const platforms = value
    ? [...value.platforms].sort((a, b) => platformName(a.id).localeCompare(platformName(b.id)))
    : []
  return (
    <>
      <Section title={uiText('Status')}>
        {status.loading && !value && (
          <Row>
            <Spinner />
          </Row>
        )}
        {status.error && (
          <Row
            detail={value ? undefined : status.error}
            right={
              <button className="secondary" onClick={status.reload}>
                {uiText('Try again')}
              </button>
            }
          >
            {uiText(value ? 'Couldn’t refresh. Showing the last status.' : 'Couldn’t load status')}
          </Row>
        )}
        {value && (
          <>
            <Row right={<small>{value.version ? 'Hermes ' + normalVersion(value.version) : '—'}</small>}>
              {uiText('Version')}
            </Row>
            <Row
              right={
                <small
                  className="gateway-state"
                  data-state={value.running === undefined ? undefined : value.running ? 'up' : 'down'}
                >
                  {value.running === undefined ? '—' : uiText(value.running ? 'Running' : 'Stopped')}
                </small>
              }
            >
              {uiText('Messaging')}
            </Row>
            <Row right={<small>{value.active ?? '—'}</small>}>{uiText('Active chats')}</Row>
          </>
        )}
        <Row action={logs}>{uiText('Recent logs')}</Row>
      </Section>
      {platforms.length > 0 && (
        <Section title={uiText('Messaging platforms')}>
          {platforms.map((platform) => {
            const up = platformUp(platform)
            return (
              <Row
                key={platform.id}
                detail={platform.error || undefined}
                action={!up && messaging ? open : undefined}
                label={
                  !up && messaging
                    ? platformName(platform.id) +
                      ', ' +
                      uiText(platformWords(platform.state)) +
                      '. ' +
                      uiText('Opens Messaging')
                    : undefined
                }
                right={
                  <small
                    className="gateway-state"
                    data-state={up ? 'up' : platformDown(platform) ? 'down' : undefined}
                  >
                    {uiText(
                      platform.error && platformWords(platform.state) === 'Connected'
                        ? 'Error'
                        : platformWords(platform.state),
                    )}
                  </small>
                }
              >
                {platformName(platform.id)}
              </Row>
            )
          })}
          <p className="platform-note">
            {uiText('For the whole gateway, all Bots together. Each Bot’s apps are set up in Messaging.')}
          </p>
        </Section>
      )}
    </>
  )
}
