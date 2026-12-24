import { useState } from 'react'
import { uiText } from '../shared/localization'
import type { Message } from '../shared/types'
import { useHQ } from '../store'
import { Dialog } from './ui'

/** An approval that timed out can still become a rule for the next request. */
export function ExpiredRule({ rule, chatKey }: { rule: NonNullable<Message['expiredRule']>; chatKey: string }) {
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const sid = useHQ((s) => s.threads[chatKey]?.sid)
  const bot = useHQ((s) => s.bots.find((item) => item.id === s.threads[chatKey]?.profile)?.name)
  const usable = useHQ((s) => s.status === 'online' && !s.host?.readOnly && !s.threads[chatKey]?.readonly)
  const [open, show] = useState(false)
  const [state, change] = useState<'ready' | 'saving' | 'saved' | 'missing'>('ready')
  const [problem, explain] = useState('')
  if (state === 'missing' || !profile || !sid) return null
  if (state === 'saved') return <span role="status"> {uiText('Allowed next time')}</span>
  if (!usable) return null
  const name = bot || profile
  async function save() {
    if (state === 'saving') return
    change('saving')
    explain('')
    try {
      const reply = await window.hq.call('saveRule', { profile: profile!, sid: sid!, request: rule.request })
      if (reply.state === 'saved' || reply.state === 'missing') {
        show(false)
        change(reply.state)
        return
      }
      explain(reply.state === 'pending' ? uiText('This request is still waiting. Answer the card instead.')
        : uiText('This rule could not be saved. Nothing changed.'))
    } catch (error) { explain(error instanceof Error ? error.message : String(error)) }
    change('ready')
  }
  return <>
    {' '}<button className="link" onClick={() => { explain(''); show(true) }}>{uiText('Allow this next time…')}</button>
    {open && (
      <Dialog header label={uiText('Allow this next time?')} onClose={() => { if (state !== 'saving') show(false) }} footer={<>
        <button className="secondary" disabled={state === 'saving'} onClick={() => show(false)}>{uiText('Cancel')}</button>
        <button className="primary" disabled={state === 'saving'} onClick={() => void save()}>
          {state === 'saving' ? uiText('Saving…') : uiText('Allow next time')}
        </button>
      </>}>
        <div className="dialog-body">
        <p>{uiText('%@ will no longer ask before commands that match:').replace('%@', () => name)}</p>
        <ul>{rule.keys.map((key) => <li key={key}>{key}</li>)}</ul>
        <p>{uiText('The expired command will not run.')}</p>
        {problem && <p role="alert">{problem}</p>}
        </div>
      </Dialog>
    )}
  </>
}
