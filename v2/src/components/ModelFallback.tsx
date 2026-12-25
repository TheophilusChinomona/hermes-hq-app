import { useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, Copy, KeyRound, SquareTerminal, TriangleAlert } from 'lucide-react'
import { uiText } from '../shared/localization'
import { canOpenAgent, canOpenWork } from '../shared/availability'
import {
  fallbackView,
  fill,
  parseFallback,
  restoredTitle,
  safeTerminalCommand,
  type FallbackView,
  type ModelFallback as Fallback,
} from '../shared/modelFallback'
import { modal, navigate, openAgent, useHQ } from '../store'
import { openTerminalWith } from '../terminalHandoff'
import { copy, Dialog, keyboardContext, Menu, type MenuPoint } from './ui'
import './modelFallback.css'

/** Terminal, model and provider pages act on the open chat's Bot, so a linked chat gets the explanation only. */
function useFixes(profile: string, linked?: boolean) {
  const host = useHQ((s) => s.host)
  const writable = !linked && !host?.readOnly && !profile.startsWith('room:')
  return {
    terminal: writable && canOpenWork(host, 'terminal'),
    keys: writable && canOpenAgent(host, 'keys'),
    providers: writable && canOpenAgent(host, 'model', 'provider-accounts'),
    model: writable,
  }
}

export function FallbackDetails({
  view,
  profile,
  linked,
  close,
}: {
  view: FallbackView
  profile: string
  linked?: boolean
  close: () => void
}) {
  const can = useFixes(profile, linked)
  const { command, envVar } = view
  const runnable = safeTerminalCommand(command)
  const leave = (action: () => void) => {
    close()
    action()
  }
  return (
    <Dialog header label={view.heading} className="fallback-dialog" onClose={close}>
      <div className="dialog-body">
        <p className="fallback-kicker">
          <TriangleAlert size={15} aria-hidden />
          {view.kicker}
        </p>
        <p className="fallback-route">
          <s>{view.primaryName}</s>
          <ArrowRight size={13} aria-hidden />
          <strong>{view.fallbackName}</strong>
          <small>{view.route}</small>
        </p>
        <p>{view.explanation}</p>
        {(command || (envVar && can.keys)) && (
          <section className="fallback-fix" aria-label={uiText('Fix on the computer running Hermes')}>
            <small>{uiText('Fix on the computer running Hermes')}</small>
            {command && (
              <div className="fallback-command">
                <code>{command}</code>
                <button className="secondary" onClick={() => void copy(command)}>
                  {uiText('Copy')}
                </button>
              </div>
            )}
            {command && can.terminal && (
              <button
                className="primary"
                onClick={() =>
                  leave(() => {
                    if (runnable) return openTerminalWith(runnable)
                    void copy(command)
                    navigate('terminal')
                  })
                }
              >
                <SquareTerminal size={15} />
                {uiText(runnable ? 'Run in Terminal' : 'Copy & Open Terminal')}
              </button>
            )}
            {view.hint && <p>{view.hint}</p>}
            {envVar && can.keys && (
              <button
                className={command && can.terminal ? 'secondary' : 'primary'}
                onClick={() => leave(() => openAgent('keys', envVar, profile))}
              >
                <KeyRound size={15} />
                {fill(view.invalidToken ? 'Check %@' : 'Set %@', envVar)}
              </button>
            )}
          </section>
        )}
        <div className="fallback-actions">
          {can.model && (
            <button className="secondary" onClick={() => leave(() => modal('model'))}>
              {uiText('Choose a Model')}
            </button>
          )}
          {can.providers && (
            <button
              className="secondary"
              onClick={() => leave(() => openAgent('model', 'provider-accounts', profile))}
            >
              {uiText(view.backup ? 'Add Backup Account' : 'Provider Settings')}
            </button>
          )}
          <button className="secondary" onClick={() => void copy(view.technical)}>
            {uiText('Copy Details')}
          </button>
        </div>
        <details>
          <summary>{uiText('Technical Details')}</summary>
          <pre>{view.technical}</pre>
        </details>
      </div>
    </Dialog>
  )
}

/** A gateway fallback line as a card or a quiet pill. Anything else returns undefined and stays a plain note. */
export function fallbackRow(text: string): { view: FallbackView } | { restored: string } | undefined {
  const parsed = parseFallback(text)
  if (parsed) return { view: fallbackView(parsed) }
  const restored = restoredTitle(text)
  return restored ? { restored } : undefined
}

export function FallbackNote({
  id,
  view,
  profile,
  linked,
}: {
  id: string
  view: FallbackView
  profile: string
  linked?: boolean
}) {
  const [open, show] = useState(false)
  const [menu, at] = useState<MenuPoint>()
  const can = useFixes(profile, linked)
  const runnable = safeTerminalCommand(view.command)
  return (
    <>
      <button
        type="button"
        data-mid={id}
        className={'fallback-note ' + view.kind}
        aria-haspopup="dialog"
        onClick={() => show(true)}
        onKeyDown={keyboardContext}
        onContextMenu={(e) => {
          e.preventDefault()
          at({ trigger: e.currentTarget, x: e.clientX, y: e.clientY })
        }}
      >
        {view.kind === 'card' && <TriangleAlert size={17} aria-hidden />}
        <span>
          <strong>{view.title}</strong>
          {view.subtitle && <small>{view.subtitle}</small>}
        </span>
        <ChevronRight size={14} aria-hidden />
      </button>
      {menu && (
        <Menu
          at={menu}
          close={() => at(undefined)}
          items={[
            ...(runnable && can.terminal
              ? [
                  {
                    label: uiText('Run in Terminal'),
                    icon: SquareTerminal,
                    action: () => openTerminalWith(runnable),
                  },
                ]
              : []),
            ...(view.command
              ? [{ label: uiText('Copy Fix Command'), icon: Copy, action: () => void copy(view.command!) }]
              : []),
            ...(can.model ? [{ label: uiText('Choose a Model'), action: () => modal('model') }] : []),
            { label: uiText('Copy Details'), icon: Copy, action: () => void copy(view.technical) },
          ]}
        />
      )}
      {open && <FallbackDetails view={view} profile={profile} linked={linked} close={() => show(false)} />}
    </>
  )
}

/** The same fix from an answer's own "Model fallback" disclosure. */
export function FallbackFix({
  notice,
  profile,
  linked,
}: {
  notice?: Fallback
  profile: string
  linked?: boolean
}) {
  const [open, show] = useState(false)
  const view = useMemo(() => notice && fallbackView(notice), [notice])
  if (view?.kind !== 'card') return null
  return (
    <>
      <button type="button" className="secondary" aria-haspopup="dialog" onClick={() => show(true)}>
        {uiText('How to Fix…')}
      </button>
      {open && <FallbackDetails view={view} profile={profile} linked={linked} close={() => show(false)} />}
    </>
  )
}
