import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check } from 'lucide-react'
import { fill } from '../../shared/modelFallback'
import { runToolSetup, useToolSetup } from '../../toolSetup'
import type { Ops } from '../../shared/types'
import { openOutside } from '../../store'
import { Row, Spinner } from '../ui'

type Provider = Ops['toolOptions'][1]['providers'][number]
export function statusWord(status: string) {
  switch (status) {
    case 'ready':
      return uiText('Ready')
    case 'needs_keys':
      return uiText('Needs keys')
    case 'needs_setup':
      return uiText('Setup required')
    case 'needs_auth':
      return uiText('Needs sign-in')
    default:
      return ''
  }
}

/** Web only: one service can search while another reads pages. */
export function WebBackends({
  provider,
  search,
  extract,
  busy,
  locked,
  choose,
}: {
  provider: Provider
  search: string
  extract: string
  busy: boolean
  locked: boolean
  choose: (capability: 'search' | 'extract') => void
}) {
  return (
    <>
      {provider.can.map((kind) => (
        <Row
          key={kind}
          right={
            provider.uses.includes(kind) ? (
              <span className="tool-in-use">
                <Check size={15} />
                {uiText(kind === 'search' ? 'Search backend' : 'Extract backend')}
              </span>
            ) : (
              !locked && (
                <button className="secondary" disabled={busy} onClick={() => choose(kind)}>
                  {uiText(kind === 'search' ? 'Use for Search' : 'Use for Extract')}
                </button>
              )
            )
          }
        >
          {uiText(kind === 'search' ? 'Search' : 'Extract')}
        </Row>
      ))}
      <p className="settings-note tool-note">
        {fill('Search: %@ · Extract: %@', search || uiText('not set'), extract || uiText('not set'))}
      </p>
    </>
  )
}

/** A backend's one-time install, run on the gateway computer. */
export function OneTimeInstall({
  profile,
  name,
  provider,
  locked,
  finished,
}: {
  profile: string
  name: string
  provider: Provider
  locked: boolean
  finished: () => void
}) {
  const target = { profile, name, provider: provider.name, setup: provider.setup }
  const job = useToolSetup(target)
  const running = job?.state === 'running'
  const before = useRef(job?.state)
  useEffect(() => {
    if (before.current === 'running' && job?.state === 'done') finished()
    before.current = job?.state
  }, [job?.state])
  const ready = provider.status === 'ready'
  return (
    <div className="tool-install">
      <strong>{uiText('One-Time Install')}</strong>
      <p role={job && !running ? 'status' : undefined}>
        {job?.state === 'done'
          ? fill('Setup complete. %@ installed.', provider.setup)
          : job?.state === 'failed'
            ? fill(
                'Setup finished with errors. Setting up %@ did not finish. Run it again, or check the computer running Hermes.',
                provider.setup,
              )
            : ready
              ? uiText('Installed. Run setup again only if something is broken.')
              : fill(
                  'This backend needs a one-time install (%@). It runs on the computer running Hermes and may take a few minutes.',
                  provider.setup,
                )}
      </p>
      {job?.state === 'failed' && job.error && <p role="alert">{errorWords(job.error)}</p>}
      {running ? (
        <p role="status" className="tool-installing">
          <Spinner size={14} /> {uiText('Installing…')}
        </p>
      ) : (
        !locked && (
          <button className="secondary" onClick={() => void runToolSetup(target)}>
            {uiText(job?.state === 'failed' ? 'Run Again' : ready || job ? 'Run Setup Again' : 'Run Setup')}
          </button>
        )
      )}
      {job?.line && job.state !== 'done' && (
        <code className="ellipsis" title={job.line}>
          {job.line}
        </code>
      )}
    </div>
  )
}

/** One key of a backend: where to get it, a private field to save it, and a confirmed remove. */
export function ToolKey({
  item,
  bot,
  busy,
  locked,
  save,
  remove,
}: {
  item: Provider['keys'][number]
  bot: string
  busy: boolean
  locked: boolean
  save: (value: string) => Promise<boolean>
  remove: () => Promise<boolean>
}) {
  const [open, show] = useState(false)
  const [asking, ask] = useState(false)
  const [secret, type] = useState('')
  const title = item.prompt || item.name
  // A saved or removed key closes its editor. A refused one stays, so it can be corrected.
  const finish = async (write: Promise<boolean>) => {
    if (!(await write)) return
    show(false)
    ask(false)
    type('')
  }
  return (
    <>
      <div className="tool-key">
        <Row
          detail={[title !== item.name && item.name, uiText(item.set ? 'Set' : 'Not Set')]
            .filter(Boolean)
            .join(' · ')}
          action={
            locked || busy
              ? undefined
              : () => {
                  show(!open)
                  ask(false)
                  type('')
                }
          }
        >
          {title}
        </Row>
        {item.url && (
          <button className="link" onClick={() => openOutside(item.url!)}>
            {uiText('Get a Key')} <ArrowUpRight size={14} />
          </button>
        )}
      </div>
      {open &&
        !locked &&
        (asking ? (
          <div className="tool-confirm">
            <strong>{fill('Remove %@?', item.name)}</strong>
            <p>{fill('%@ loses this key.', bot)}</p>
            <div>
              <button className="secondary" disabled={busy} onClick={() => ask(false)}>
                {uiText('Cancel')}
              </button>
              <button className="secondary danger" disabled={busy} onClick={() => void finish(remove())}>
                {uiText('Remove')}
              </button>
            </div>
          </div>
        ) : (
          <form
            className="tool-key-form"
            onSubmit={(e) => {
              e.preventDefault()
              if (busy || !secret.trim()) return
              void finish(save(secret))
            }}
          >
            <label>
              {item.name}
              <input
                className="field"
                type="password"
                autoComplete="new-password"
                autoFocus
                value={secret}
                placeholder={item.hint || uiText(item.set ? 'Enter a new value' : 'Paste the key')}
                onChange={(e) => type(e.target.value)}
              />
            </label>
            <div className="agent-actions left">
              <button className="secondary" type="submit" disabled={busy || !secret.trim()}>
                {uiText('Save')}
              </button>
              {item.set && (
                <button className="secondary danger" type="button" disabled={busy} onClick={() => ask(true)}>
                  {uiText('Remove')}
                </button>
              )}
            </div>
          </form>
        ))}
    </>
  )
}
