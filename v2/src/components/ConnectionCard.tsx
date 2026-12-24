import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import type { Ops, Question, Thread } from '../shared/types'
import type * as W from '../../vendor/hermes/gateway-contract.generated'
import { uiText } from '../shared/localization'
import { loadChat, modal, toast, update, useHQ } from '../store'
import { appName, via } from './appDirectory'
import { Brand } from './Brand'
import { Button, Spinner } from './ui'
import './connection-card.css'

type Target = W.ConnectionOperationTarget
type Act = (action: Ops['connectionCard'][0]['action'], target?: Target, env?: Record<string, string>) => Promise<void>
const fill = (text: string, ...values: string[]) => {
  let at = 0
  return uiText(text).replace(/%@/g, () => values[at++] ?? '')
}
/* The person's own click, kept across chat switches. A link that arrives after the click
   opens by itself; a link that arrives without one never does. */
const wanted = new Set<string>()
const opened = new Set<string>()

const finished = (target: Target) => target.state === 'connected' || target.state === 'skipped'
const links = (target: Target) => target.kind === 'connector' || target.kind === 'mcp'
function verb(target: Target) {
  if (target.action === 'enable') return 'Turn on'
  if (target.action === 'disable') return 'Turn off'
  if (target.action === 'remove') return 'Remove'
  if (!links(target)) return 'Install'
  return target.action === 'reconnect' ? 'Reconnect' : 'Connect'
}
function words(target: Target, bot: string, waiting: boolean, working: boolean): [title: string, detail: string] {
  const name = target.display || appName(target.name)
  const failed = target.state === 'failed' || target.state === 'expired'
  if (target.state === 'connected') return [fill(links(target) ? '%@ connected' : '%@ is ready', name), '']
  if (target.state === 'skipped') return [name, uiText('Skipped')]
  if (failed)
    return [fill('%@ didn’t connect', name),
      target.state === 'expired' ? uiText('The sign-in took too long. Try again.') : target.detail || uiText('Check the account and try again.')]
  if (waiting) return [fill('Finish signing in to %@', name), fill('%@ will continue when you’re done.', bot)]
  if (working)
    return [fill('Setting up %@…', name), fill('%@ will continue when it’s ready.', bot)]
  if (target.action === 'reconnect') return [fill('Sign in to %@ again', name), uiText('Your sign-in expired.')]
  const title = fill(verb(target) + ' %@', name)
  if (target.required_env?.length) return [title, uiText('Needs a one-time setup.')]
  return [title, target.description || fill('%@ needs this to continue.', bot)]
}

function TargetRow({ q, target, bot, disabled, single, act }: {
  q: Question; target: Target; bot: string; disabled: boolean; single: boolean; act: Act
}) {
  const key = JSON.stringify([q.frame, target.name])
  const url = target.state === 'initiated' ? target.connect_url || '' : ''
  const [asked, ask] = useState(() => wanted.has(key))
  const [setup, showSetup] = useState(false)
  const [env, setEnv] = useState<Record<string, string>>({})
  const failed = target.state === 'failed' || target.state === 'expired'
  const waiting = !!url && opened.has(url)
  const working = asked && !failed && !finished(target) && !url
  const fields = target.required_env ?? []
  const want = (on: boolean) => {
    if (on) wanted.add(key)
    else wanted.delete(key)
    ask(on)
  }
  const open = async () => {
    opened.add(url)
    want(true)
    try {
      await window.hq.call('external', { url })
    } catch (error) {
      toast(error)
    }
  }
  useEffect(() => {
    if (asked && url && !opened.has(url)) void open()
    // A missing value sends the row back to its fields.
    if (asked && target.state === 'pending' && fields.length && /^waiting for /.test(target.detail ?? '')) {
      want(false)
      showSetup(true)
    }
    if (finished(target)) want(false)
  }, [asked, url, target.state, target.detail])
  useEffect(() => {
    if (!waiting) return
    // Coming back from the browser is the moment the sign-in usually finished.
    const wake = () => void act('wake').catch(() => {})
    window.addEventListener('focus', wake)
    return () => window.removeEventListener('focus', wake)
  }, [waiting, act])
  const run = async (action: 'approve' | 'skip' | 'retry', values?: Record<string, string>) => {
    want(action !== 'skip')
    try {
      await act(action, target, values)
    } catch (error) {
      want(false)
      toast(error)
    }
  }
  const start = () => {
    if (url) return void open()
    if (failed) return void run('retry')
    if (fields.length && !setup) return showSetup(true)
    void run('approve', env).then(() => {
      setEnv({})
      showSetup(false)
    })
  }
  const [title, detail] = words(target, bot, waiting, working)
  const missing = fields.some((field) => field.required && !(env[field.name] ?? field.default).trim())
  return (
    <div className="connection-target">
      <Brand slug={target.name} />
      <span className="connection-copy">
        <strong>{title}{target.state === 'connected' && <Check size={15} aria-hidden="true" />}</strong>
        {links(target) && <small>{uiText(target.kind === 'connector' ? via.nous : via.hermes)}</small>}
        {detail && <small role={failed ? 'alert' : undefined}>{detail}</small>}
        {!finished(target) && target.state === 'pending' && target.launch && <code>{target.launch.target}</code>}
        {!finished(target) && target.scan && target.scan.status !== 'passed' && <small className="danger">{target.scan.summary}</small>}
      </span>
      {!finished(target) && (
        <span className="connection-actions">
          {(waiting || working) && <Spinner />}
          {waiting && (
            <button className="secondary" type="button" disabled={disabled} onClick={() => void open()}>{uiText('Open again')}</button>
          )}
          {(single || waiting || working) && (
            <button className="link" type="button" disabled={disabled} onClick={() => void run('skip')}>
              {waiting || working ? uiText('Cancel') : uiText('Not now')}
            </button>
          )}
          {!waiting && !working && !setup && (
            <button className={single ? 'primary' : 'secondary'} type="button" disabled={disabled} onClick={start}>
              {failed ? uiText('Try again') : fields.length ? uiText('Set up') : uiText(verb(target))}
            </button>
          )}
        </span>
      )}
      {setup && !waiting && !working && !finished(target) && (
        <form className="connection-setup" onSubmit={(event) => {
          event.preventDefault()
          if (!missing) start()
        }}>
          {target.instructions && <p>{target.instructions}</p>}
          {fields.map((field) => (
            <label key={field.name}>
              {field.prompt || field.name}{!field.required && ' · ' + uiText('Optional')}
              <input className="field" type={field.secret ? 'password' : 'text'} autoComplete="off" spellCheck={false}
                disabled={disabled} value={env[field.name] ?? field.default}
                onChange={(event) => setEnv({ ...env, [field.name]: event.target.value })} />
            </label>
          ))}
          <button className="primary" type="submit" disabled={disabled || missing}>{uiText(verb(target))}</button>
        </form>
      )}
    </div>
  )
}

/** A Bot asks for an app. One click opens the sign-in, and the Bot carries on by itself. */
export function ConnectionCard({ q, t, chatKey }: { q: Question; t: Thread; chatKey: string }) {
  const bot = useHQ((s) => s.bots.find((b) => b.id === t.profile)?.name) || t.profile
  const online = useHQ((s) => s.status === 'online')
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const [sending, send] = useState(false)
  const [now, clock] = useState(Date.now)
  const targets = q.targets ?? []
  const lost = !!t.promptDisconnected || !!t.error
  const expired = !!q.expiresAt && q.expiresAt <= now
  const disabled = readOnly || !online || sending || !!t.cachedAt || !!t.readonly || !t.sid
  useEffect(() => {
    if (!q.expiresAt || expired) return
    const timer = setTimeout(() => clock(Date.now()), Math.max(0, q.expiresAt - Date.now() + 1))
    return () => clearTimeout(timer)
  }, [q.expiresAt, expired])
  const [act] = useState(() => async (action: Ops['connectionCard'][0]['action'], target?: Target, env?: Record<string, string>) => {
    if (action !== 'wake') send(true)
    try {
      await window.hq.call('connectionCard', {
        profile: t.profile, sid: t.sid!, id: q.id, action, name: target?.name, env,
      })
    } finally {
      if (action !== 'wake') send(false)
    }
  })
  const resize = () => update(chatKey, (old) => ({
    ...old, prompts: old.prompts.map((p) => (p.id === q.id && p.type === q.type ? { ...p, minimized: !p.minimized } : p)),
  }))
  const single = targets.length === 1
  const open = targets.filter((target) => !finished(target))
  const heading = single ? '' : targets.length ? fill('%@ needs %@ apps for this', bot, String(targets.length)) : uiText('Connect your apps')
  if (q.minimized)
    return (
      <div className="prompt compact-prompt">
        <button type="button" className="link" onClick={resize}>
          <ChevronUp size={14} />{heading || words(targets[0], bot, false, false)[0]}
        </button>
      </div>
    )
  return (
    <div className="prompt connection-card" data-single={single || undefined} role="group" aria-label={uiText('Connection request')}>
      {heading && (
        <div className="connection-heading">
          <strong>{heading}</strong>
          <Button plain icon={ChevronDown} label={uiText('Minimize request')} onClick={resize} />
        </div>
      )}
      {lost || expired ? (
        <div className="prompt-options" role="status">
          <span>{expired ? uiText('This request expired.') : uiText('Reconnect to review this request.')}</span>
          <button className="secondary" type="button"
            onClick={() => void loadChat(chatKey, false, t.promptDisconnected ? 'retry' : undefined)}>{uiText('Refresh chat')}</button>
        </div>
      ) : (
        <>
          <div className="connection-list" aria-live="polite">
            {targets.map((target) => (
              <TargetRow key={target.name} q={q} target={target} bot={bot} disabled={disabled} single={single} act={act} />
            ))}
          </div>
          {!targets.length && (
            <p className="connection-suggested">
              {q.suggested?.length
                ? fill('%@ suggests %@.', bot, q.suggested.map(appName).join(', '))
                : fill('Choose the apps %@ can use, then continue.', bot)}
            </p>
          )}
          {!single && (
            <div className="connection-footer">
              <button className="link" type="button" disabled={disabled} onClick={() => void act('continue').catch(toast)}>
                {!targets.length ? uiText('Continue') : open.length > 1 ? uiText('Continue without them') : uiText('Continue without it')}
              </button>
              {!targets.length && (
                <button className="primary" type="button" disabled={disabled} onClick={() => modal('connect-apps', t.profile)}>
                  {uiText('Connect Apps')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
