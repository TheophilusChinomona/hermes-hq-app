import { useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { uiText } from '../shared/localization'
import { get, pref, sendMode, useHQ } from '../store'
import { dismissAutoTip, turnOnAuto, undoAuto, useAutoTip } from '../autoTip'
import type { AdvancedPreferences } from '../shared/sync'
import './sessions.css'

const save = (appearance: AdvancedPreferences) => pref({ appearance })

/** Suggests Auto once, after a follow-up is sent during a reply. */
export function AutoTip() {
  const stage = useAutoTip((s) => s.stage)
  const view = useHQ((s) => s.modal)
  const [host, place] = useState<Element>(document.body)
  useLayoutEffect(() => {
    place(document.querySelector('dialog[open]') || document.body)
  }, [view, stage])
  if (!stage) return null
  const offer = stage === 'offer'
  return createPortal(
    <div className="toast session-undo auto-tip" role="status" onClick={dismissAutoTip}>
      <span>
        {offer ? uiText('Keep chatting while Hermes works.') : uiText('Auto is on for future messages.')}
      </span>
      <button
        className="secondary"
        onClick={(e) => {
          e.stopPropagation()
          const { prefs } = get()
          if (offer) turnOnAuto(prefs, sendMode(prefs), save)
          else undoAuto(prefs, save)
        }}
      >
        {offer ? uiText('Turn On Auto') : uiText('Undo')}
      </button>
    </div>,
    host,
  )
}
