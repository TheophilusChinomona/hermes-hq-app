import { errorWords } from '../shared/errorWords'
import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { uiText } from '../shared/localization'
import { errorText } from '../shared/identity'
import { askMode, askModes, type ClawAsk } from '../shared/clawAsk'
import { Row, Select, Spinner, useResource } from './ui'

/** An OpenClaw gateway's approval policy beside the chat's model. It covers every chat on the gateway. */
export function ClawApprovalsRow({ profile, disabled }: { profile: string; disabled: boolean }) {
  const policy = useResource(() => window.hq.call('clawAsk', { profile, action: 'read' }), [profile])
  const [saved, keep] = useState<{ profile: string; policy: ClawAsk }>()
  const [saving, wait] = useState(false)
  const [error, fail] = useState('')
  const current = saved?.profile === profile ? saved.policy : policy.value
  if (!current && !policy.error)
    return policy.loading ? (
      <Row icon={ShieldCheck} right={<Spinner />}>
        {uiText('Approvals')}
      </Row>
    ) : null
  const mode = current?.mode
  async function change(value: string) {
    const next = askMode(value)
    if (!next || next === mode) return
    fail('')
    wait(true)
    try {
      const result = await window.hq.call('clawAsk', { profile, action: 'set', mode: next })
      if (result) keep({ profile, policy: result })
    } catch (e) {
      fail(uiText('Couldn’t change approvals.') + ' ' + errorWords(errorText(e)))
      keep(undefined)
      policy.reload()
    } finally {
      wait(false)
    }
  }
  const words = askModes.find(([id]) => id === mode)
  return (
    <>
      <Row
        icon={ShieldCheck}
        detail={
          words
            ? uiText(words[2]) +
              ' · ' +
              uiText(current?.canEdit ? 'All chats on this gateway' : 'Only an admin device can change this')
            : current?.note && uiText(current.note)
        }
        right={
          mode && (
            <Select
              label={uiText('When the gateway asks before a command runs')}
              value={mode}
              disabled={disabled || saving || !current?.canEdit}
              options={askModes.map(([id, name]) => [id, uiText(name)])}
              change={(value) => void change(value)}
            />
          )
        }
      >
        {uiText('Approvals')}
      </Row>
      {(error || policy.error) && (
        <p role="alert" className="error">
          {error || uiText('Couldn’t read the approval policy.') + ' ' + policy.error}
        </p>
      )}
    </>
  )
}
