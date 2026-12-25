import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { cancelRequest, sendConfirmed, useChatRequest } from '../chatRequest'
import { selectBot, toast } from '../store'
import { copy, Dialog } from './ui'

/** The exact words, then Cancel or Send. Nothing is sent without Send. */
export function ChatRequestDialog() {
  const request = useChatRequest((s) => s.pending)
  if (!request) return null
  const { failure, title, words, profile, id, row } = request
  const open = () => {
    cancelRequest()
    void selectBot(profile, id, false, row, true).catch(toast)
  }
  return (
    <Dialog
      header
      label={failure ? uiText('Couldn’t send message') : title}
      onClose={cancelRequest}
      footer={
        failure ? (
          <>
            <button className="secondary" onClick={() => void copy(words)}>
              {uiText('Copy message')}
            </button>
            <button className="secondary" onClick={open}>
              {uiText('Open chat')}
            </button>
            <button className="primary" data-focus onClick={cancelRequest}>
              {uiText('OK')}
            </button>
          </>
        ) : (
          <>
            <button className="secondary" onClick={cancelRequest}>
              {uiText('Cancel')}
            </button>
            <button className="primary" data-focus onClick={sendConfirmed}>
              {uiText('Send')}
            </button>
          </>
        )
      }
    >
      <div className="dialog-body chat-request">
        {failure && <p role="alert">{errorWords(failure)}</p>}
        <p>{words}</p>
      </div>
    </Dialog>
  )
}
