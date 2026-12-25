import { uiText } from '../shared/localization'
import { markAllChats, useMarkAll } from '../markAllChats'
import { Feedback } from './ui'
import { useGatewayScope } from './sessionDirectory'

// Only what failed is tried again. Another gateway never inherits it.
export function MarkAllFeedback() {
  const scope = useGatewayScope()
  const { busy, failed, scope: owner } = useMarkAll()
  if (owner !== scope || (!busy && !failed.length)) return null
  return (
    <Feedback
      loading={busy}
      error={
        uiText('Couldn’t mark every chat as read.') +
        ' ' +
        failed.map((item) => '@' + item.profile).join(', ')
      }
      reload={() => void markAllChats(failed)}
    />
  )
}
