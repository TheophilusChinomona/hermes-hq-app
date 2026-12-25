import { uiText } from '../shared/localization'
import { toast } from '../store'
import type { LiveChoice } from '../shared/liveProgress'
import { Row, Toggle, useResource } from './ui'

/** One choice for this Mac, whichever gateway's window shows it. */
export function MenuBarSettings() {
  const choice = useResource(() => window.hq.call('liveProgressChoice', {}), [], true)
  const { value } = choice
  if (!value) return null
  const change = (next: Partial<LiveChoice>) =>
    void window.hq.call('liveProgressChoice', next).then(choice.reloadWith).catch(toast)
  return (
    <>
      <Row
        detail={uiText(
          value.on && value.grouped
            ? 'Combines active replies and jobs into a single menu bar item. Click any row to jump straight to that chat or job. Voice chat’s own controls aren’t affected.'
            : 'A bot’s reply that’s still going, or a job you run from Jobs, shows in the menu bar until it’s done. Voice chat’s own controls aren’t affected.',
        )}
        right={
          <Toggle label={uiText('Show Progress in Menu Bar')} on={value.on} change={(on) => change({ on })} />
        }
      >
        {uiText('Show Progress in Menu Bar')}
      </Row>
      {value.on && (
        <Row
          right={
            <Toggle
              label={uiText('Group Into One Item')}
              on={value.grouped}
              change={(grouped) => change({ grouped })}
            />
          }
        >
          {uiText('Group Into One Item')}
        </Row>
      )}
    </>
  )
}
