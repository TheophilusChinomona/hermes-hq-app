import { uiText } from '../shared/localization'
import { useState } from 'react'
import type { ChatApprovalState } from '../shared/chatApprovals'
import { errorText } from '../shared/identity'
import { Row, Toggle, useResource } from './ui'

/** Shown only when this chat's Hermes can refuse everything that is not already approved. */
export function ChatApprovals({ profile, sid, disabled }: { profile: string; sid: string; disabled: boolean }) {
  const loaded = useResource(
    () => window.hq.call('chatApproval', { profile, sid, action: 'status' }).catch(() => undefined),
    [profile, sid],
  )
  const [changed, change] = useState<ChatApprovalState>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const state = changed ?? loaded.value
  if (!state?.supported) return null
  async function apply(on: boolean) {
    if (busy || disabled) return
    wait(true)
    fail('')
    try {
      change(await window.hq.call('chatApproval', { profile, sid, action: on ? 'on' : 'off' }))
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <Row
        detail={state.on
          ? uiText('Anything else is skipped in this chat. Skipped so far: %@').replace('%@', String(state.skipped))
          : uiText('Skip anything in this chat that would ask you first.')}
        right={<Toggle label={uiText('Only what I already approved')} on={state.on} disabled={disabled || busy}
          change={(on) => void apply(on)} />}
      >
        {uiText('Only what I already approved')}
      </Row>
      {state.report && <p className="hint approval-report" role="status">{state.report}</p>}
      {error && <p className="error approval-report" role="alert">{error}</p>}
    </>
  )
}
