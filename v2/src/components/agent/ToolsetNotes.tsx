import { uiText } from '../../shared/localization'
import { useState } from 'react'
import { Check } from 'lucide-react'
import { fill } from '../../shared/modelFallback'
import {
  backendSaved,
  backendWarning,
  backendWord,
  localFallback,
  type TerminalBackend,
} from '../../shared/terminalBackends'
import type { AgentNavigate } from '../../shared/agent'
import { Dialog, Feedback, Row, Section, useResource } from '../ui'
import { useAction } from './Workspace'

/** Where terminal commands run. One that isn't set up asks first, because it leaves new chats without a terminal. */
export function TerminalBackends({ profile, locked }: { profile: string; locked: boolean }) {
  const data = useResource(() => window.hq.call('terminalBackends', { profile }), [profile], true)
  const action = useAction()
  const [asking, ask] = useState<TerminalBackend>()
  const [notice, tell] = useState('')
  const list = data.value?.backends
  const set = (item: TerminalBackend) =>
    action.run(async () => {
      tell('')
      await window.hq.call('setTerminalBackend', { profile, name: item.name, ready: item.status === 'ready' })
      ask(undefined)
      tell(backendSaved(item))
      data.reload()
    })
  // A gateway without this list leaves the setting where it was, in Advanced settings.
  if (data.value && !list) return null
  const active = list?.find((b) => b.active)
  const local = list && !locked && localFallback(list)
  return (
    <Section title={uiText('Execution Backend')}>
      {!list && <Feedback {...data} error={data.error && uiText('Couldn’t load terminal backends')} />}
      {list?.map((item) => (
        <Row
          key={item.name}
          current={item.active}
          detail={
            <>
              {item.description && <span className="tool-line">{item.description}</span>}
              <span className="tool-line" data-status={item.status}>
                {backendWord(item)}
              </span>
              {item.status !== 'ready' && item.detail && <span className="tool-line">{item.detail}</span>}
            </>
          }
          right={
            item.active ? (
              <span className="tool-in-use">
                <Check size={15} />
                {uiText('In use')}
              </span>
            ) : (
              <span />
            )
          }
          action={
            locked || action.busy || item.active
              ? undefined
              : () => {
                  action.reset()
                  if (item.status === 'ready') void set(item)
                  else ask(item)
                }
          }
        >
          {item.label}
        </Row>
      ))}
      {active && active.status !== 'ready' && (
        <p role="alert" className="settings-note tool-note error">
          {uiText(
            'This backend is currently selected without full setup — commands will fail until setup is complete.',
          )}
        </p>
      )}
      {local && <Row action={action.busy ? undefined : () => void set(local)}>{uiText('Use Local')}</Row>}
      {!asking && action.feedback}
      {notice && (
        <p role="status" className="settings-note tool-note">
          {notice}
        </p>
      )}
      {asking && (
        <Dialog
          header
          label={fill('Select %@ Anyway?', asking.label)}
          onClose={() => {
            if (!action.busy) ask(undefined)
          }}
          footer={
            <>
              <button className="secondary" data-focus disabled={action.busy} onClick={() => ask(undefined)}>
                {uiText('Cancel')}
              </button>
              <button className="primary" disabled={action.busy} onClick={() => void set(asking)}>
                {uiText('Select Anyway')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            {backendWarning(asking)}
            {action.feedback}
          </div>
        </Dialog>
      )}
    </Section>
  )
}

/** A saved backend that still needs the Nous account. */
export function NousNotice({ provider, go }: { provider: string; go: AgentNavigate }) {
  return (
    <Row
      detail={fill('%@ is saved but will only work once you sign in with your Nous account.', provider)}
      action={() => go('model', 'provider-accounts')}
    >
      {uiText('Sign in with your Nous account.')}
    </Row>
  )
}

/** What a toolset's own setup can't show: a model picked elsewhere, or a step on the Hermes computer. */
export function ToolsetNotes({
  profile,
  name,
  bot,
  go,
}: {
  profile: string
  name: string
  bot: string
  go: AgentNavigate
}) {
  const vision = name === 'vision'
  // Gateways without a vision helper have nowhere to choose the model.
  const helpers = useResource(async () => {
    if (!vision) return false
    const { data } = await window.hq.call('modelSetup', { profile, action: 'load', area: 'helpers' })
    return 'tasks' in data && data.tasks.some((task) => task.task === 'vision')
  }, [profile, vision])
  const note = vision
    ? uiText(
        'Vision uses your auxiliary model configuration — the image-capable model is picked there, not per-provider here.',
      )
    : name === 'browser'
      ? fill(
          'To let %@ browse with your saved logins, turn on Use My Real Browser Profile in Hermes on the computer running Hermes.',
          bot,
        )
      : ''
  if (!note) return null
  return (
    <>
      {helpers.value && <Row action={() => go('model', 'helpers')}>{uiText('Choose Vision Model')}</Row>}
      <p className="settings-note tool-note">{note}</p>
    </>
  )
}
