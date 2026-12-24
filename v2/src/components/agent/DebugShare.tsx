import { useState } from 'react'
import type { DebugShare } from '../../../electron/debugShare'
import { errorText } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import type { Bot } from '../../shared/types'
import { useHQ } from '../../store'
import { copy, Dialog, Feedback, Row, Spinner } from '../ui'

export function ShareWithNous({ bot }: { bot: Bot }) {
  const locked = useHQ((s) => !!s.host?.readOnly)
  const [open, show] = useState(false)
  if (locked) return null
  return (
    <>
      <button className="secondary" onClick={() => show(true)}>{uiText('Share with Nous…')}</button>
      {open && <ShareDialog bot={bot} close={() => show(false)} />}
    </>
  )
}

function ShareDialog({ bot, close }: { bot: Bot; close: () => void }) {
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const [sent, finish] = useState<DebugShare>()
  const send = async () => {
    if (busy) return
    work(true)
    fail('')
    try {
      finish(await window.hq.call('shareDebugReport', { profile: bot.id, confirmed: true }))
    } catch (e) {
      fail(errorText(e))
    } finally {
      work(false)
    }
  }
  return (
    <Dialog
      header
      label={uiText('Share with Nous')}
      onClose={() => { if (!busy) close() }}
      footer={sent
        ? <>
            <button className="secondary" onClick={() => void copy(sent.reference)}>{uiText('Copy reference ID')}</button>
            <button className="primary" onClick={close}>{uiText('Done')}</button>
          </>
        : <>
            <button className="secondary" disabled={busy} onClick={close}>{uiText('Cancel')}</button>
            <button className="primary" disabled={busy} onClick={() => void send()}>
              {busy ? <><Spinner size={14} /> {uiText('Sending…')}</> : error ? uiText('Try again') : uiText('Send to Nous')}
            </button>
          </>}
    >
      <div className="dialog-body">
        {sent ? (
          <>
            <p role="status">{uiText('Nous received the report. Give them this reference ID when you ask for help.')}</p>
            <Row detail={sent.expires && uiText('Kept until %@').replace('%@', new Date(sent.expires).toLocaleDateString())}>
              <code>{sent.reference}</code>
            </Row>
          </>
        ) : (
          <>
            <p>{uiText('This sends the full logs of %@ privately to the Nous team. Hermes hides recognized keys and passwords first, but the logs can include parts of your chats.').replace('%@', bot.name)}</p>
            <p>{uiText('It can take a few minutes.')}</p>
          </>
        )}
        {error && <Feedback loading={false} error={error} />}
      </div>
    </Dialog>
  )
}
