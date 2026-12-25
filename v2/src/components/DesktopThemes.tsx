import { useState } from 'react'
import { computerText } from '../computerText'
import { desktopThemeFailure, desktopThemeLink } from '../shared/desktopThemes'
import { fillWords } from '../shared/hermesUpdate'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { useHQ } from '../store'
import { localGateway } from './Gateways'
import { copy, Feedback, Row, Section, useResource } from './ui'

/** HQ's own look for the Hermes desktop app, added to a gateway's computer. */
export function DesktopThemes() {
  const mac = useHQ((s) => s.host?.platform === 'darwin')
  const locked = useHQ((s) => !!s.host?.readOnly)
  const list = useResource(() => window.hq.call('gatewayList', undefined), [], true)
  const [adding, add] = useState<string[]>([])
  const [notes, note] = useState<Record<string, { text: string; failed?: boolean }>>({})
  const [copied, share] = useState(false)
  async function install(gateway: string) {
    add((ids) => [...ids, gateway])
    note(({ [gateway]: _old, ...rest }) => rest)
    let result: { text: string; failed?: boolean }
    try {
      const answer = await window.hq.call('desktopTheme', { gateway })
      result = answer.added
        ? {
            text: uiText(
              'Added. In the desktop app, open Settings › Appearance › Theme and pick Hermes HQ or Nous High Contrast.',
            ),
          }
        : {
            text: fillWords(computerText(desktopThemeFailure(answer.status)), String(answer.status)),
            failed: true,
          }
    } catch (error) {
      result = { text: uiText(errorText(error)), failed: true }
    }
    note((all) => ({ ...all, [gateway]: result }))
    add((ids) => ids.filter((id) => id !== gateway))
  }
  const all = list.value && [localGateway, ...list.value.gateways].filter((row) => !row.engine)
  const active = list.value?.active
  const rows = all && [...all.filter((row) => row.id === active), ...all.filter((row) => row.id !== active)]
  return (
    <Section
      title={
        <span tabIndex={-1} data-setting-focus="HQ Themes for Desktop">
          {uiText('HQ Themes for Desktop')}
        </span>
      }
    >
      <Row
        className="gateway-description"
        detail={uiText(
          'Two themes for the Hermes desktop app: Hermes HQ, this app’s look, and Nous High Contrast.',
        )}
      >
        {uiText('Add HQ’s look to Hermes Desktop')}
      </Row>
      {!rows && <Feedback {...list} />}
      {rows?.map((row) => {
        const busy = adding.includes(row.id)
        const said = notes[row.id]
        return (
          <Row
            key={row.id}
            detail={
              said ? (
                <span role={said.failed ? 'alert' : 'status'} className={said.failed ? 'error' : undefined}>
                  {said.text}
                </span>
              ) : row.id === active ? (
                uiText('In use')
              ) : row.id ? (
                row.base
              ) : (
                uiText(mac ? 'On this Mac' : 'On this computer')
              )
            }
            right={
              <button
                type="button"
                className="secondary"
                disabled={busy || (locked && row.id === active)}
                aria-label={fillWords(uiText('Add to %@'), row.name)}
                onClick={() => void install(row.id)}
              >
                {uiText(busy ? 'Adding…' : said && !said.failed ? 'Added' : 'Add')}
              </button>
            }
          >
            {row.name}
          </Row>
        )
      })}
      <Row
        detail={uiText(
          copied
            ? 'Copied. In that Hermes app’s Settings, open Plugins › Manage plugins › Install from Git and paste the link.'
            : 'Hermes app on another computer? Copy the link to add the themes there.',
        )}
        right={
          <button
            type="button"
            className="secondary"
            aria-label={uiText('Copy Install from Git Link')}
            onClick={() => void copy(desktopThemeLink).then(() => share(true))}
          >
            {uiText('Copy Link')}
          </button>
        }
      >
        {uiText('Another computer')}
      </Row>
    </Section>
  )
}
