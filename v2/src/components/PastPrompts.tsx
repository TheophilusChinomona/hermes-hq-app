import { uiText } from '../shared/localization'
import { pastPromptsKey } from '../shared/pastPrompts'
import { pref, toast, useHQ } from '../store'
import { Row, Toggle } from './ui'

export function PastPromptSettings() {
  const appearance = useHQ((s) => s.prefs.appearance)
  const title = uiText('Suggest from past messages')
  return (
    <>
      <Row
        detail={uiText('Completes what you type from your own messages to this Bot. They are encrypted on this Mac and never sent anywhere.')}
        right={
          <Toggle
            label={title}
            on={appearance[pastPromptsKey] !== false}
            change={(on) => pref({ appearance: { ...appearance, [pastPromptsKey]: on } })}
          />
        }
      >
        {title}
      </Row>
      <Row
        action={() =>
          void window.hq
            .call('promptHistory', { clear: true })
            .then(() => {
              window.dispatchEvent(new Event('hq-past-prompts'))
              toast(uiText('Past messages cleared.'))
            })
            .catch(toast)
        }
      >
        {uiText('Clear past messages')}
      </Row>
    </>
  )
}
