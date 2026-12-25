import { useEffect, useRef, useState } from 'react'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { errorText } from '../shared/identity'
import { isOpenClaw } from '../shared/availability'
import { toast, useHQ } from '../store'
import { Row, Section, Spinner } from './ui'
import type { SkillUpdate } from '../../electron/skillHub'
import './skillHub.css'

/** False once the component has closed, so a late result can still be reported elsewhere. */
function useOpen() {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  return open
}
const named = (text: string, name: string) => uiText(text).replace('%@', () => name)

/** Newer versions of this Bot’s Skills Hub skills. The page holds this, so opening a skill keeps a running update. */
export function useSkillUpdates(profile: string, changed: () => void) {
  const hidden = useHQ((s) => !!s.host?.readOnly || isOpenClaw(s.host))
  const [updates, show] = useState<SkillUpdate[]>()
  const [busy, wait] = useState<'check' | 'update'>()
  const [note, say] = useState('')
  const [error, fail] = useState<{ title: string; text: string }>()
  const open = useOpen()
  async function run(action: 'check' | 'update') {
    if (busy) return
    wait(action)
    fail(undefined)
    say('')
    try {
      if (action === 'update') {
        await window.hq.call('skillHub', { profile, action: 'update' })
        show(undefined)
        say('Skills updated for new chats.')
        changed()
      } else {
        const found = (await window.hq.call('skillHub', { profile, action: 'updates' })).updates ?? []
        show(found)
        if (!found.length) say('All skills are up to date.')
      }
    } catch (e) {
      const text = uiText(errorText(e)),
        title = uiText(action === 'update' ? 'Couldn’t Update Skills' : 'Couldn’t Check for Updates')
      if (open.current) fail({ title, text })
      else if (action === 'update') toast(title + ': ' + text)
    } finally {
      wait(undefined)
    }
  }
  return { hidden, updates, busy, note, error, run }
}

/** It only checks when asked. */
export function SkillUpdates({
  state,
  searching,
}: {
  state: ReturnType<typeof useSkillUpdates>
  searching: boolean
}) {
  const { hidden, updates, busy, note, error, run } = state
  if (hidden) return null
  return (
    <div className="skill-updates">
      <div className="agent-actions left" aria-busy={!!busy}>
        <button className="secondary" disabled={!!busy} onClick={() => void run('check')}>
          {uiText('Check for Updates')}
        </button>
        {!!updates?.length && !searching && (
          <button className="primary" disabled={!!busy} onClick={() => void run('update')}>
            {uiText('Update All')}
          </button>
        )}
        {busy && <Spinner />}
        <small role="status">
          {busy
            ? uiText(busy === 'check' ? 'Checking for Updates…' : 'Updating skills…')
            : note && uiText(note)}
        </small>
      </div>
      {error && (
        <p role="alert" className="error">
          <strong>{error.title}</strong> {error.text}
        </p>
      )}
      {!!updates?.length && !searching && (
        <Section title={uiText('Updates Available')}>
          {updates.map((item) => (
            <Row key={item.id} detail={item.source}>
              {item.name}
            </Row>
          ))}
        </Section>
      )}
    </div>
  )
}

/** Shown only for skills from the Skills Hub: Hermes keeps bundled and hand-written skills. */
export function UninstallSkill({
  profile,
  name,
  removed,
  changed,
}: {
  profile: string
  name: string
  removed: () => void
  changed: () => void
}) {
  const hidden = useHQ((s) => !!s.host?.readOnly || isOpenClaw(s.host))
  const [fromHub, know] = useState(false)
  const [asking, ask] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const open = useOpen()
  useEffect(() => {
    let current = true
    if (!hidden)
      void window.hq.call('skillHub', { profile, action: 'installed' }).then(
        (result) => {
          if (current) know(!!result.installed?.includes(name))
        },
        () => {},
      )
    return () => {
      current = false
    }
  }, [profile, name, hidden])
  if (hidden || !fromHub) return null
  async function uninstall() {
    if (busy) return
    wait(true)
    fail('')
    try {
      await window.hq.call('skillHub', { profile, action: 'uninstall', name })
      if (open.current) removed()
    } catch (e) {
      const text = uiText(errorText(e))
      if (open.current) fail(text)
      else toast(named('Couldn’t Uninstall %@', name) + ' ' + text)
    } finally {
      wait(false)
      ask(false)
      // The gateway may have removed it even when this failed or the page moved on.
      changed()
    }
  }
  return (
    <Section>
      {asking ? (
        <div className="skill-uninstall" aria-busy={busy}>
          <strong>{named('Uninstall %@?', name)}</strong>
          <div className="agent-actions left">
            <button className="secondary" autoFocus disabled={busy} onClick={() => ask(false)}>
              {uiText('Cancel')}
            </button>
            <button className="secondary danger" disabled={busy} onClick={() => void uninstall()}>
              {uiText(busy ? 'Uninstalling…' : 'Uninstall')}
            </button>
          </div>
        </div>
      ) : (
        <Row className="danger" action={() => ask(true)}>
          {uiText('Uninstall')}
        </Row>
      )}
      {error && (
        <p role="alert" className="error">
          <strong>{named('Couldn’t Uninstall %@', name)}</strong> {errorWords(error)}
        </p>
      )}
    </Section>
  )
}
