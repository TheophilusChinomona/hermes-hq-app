import { uiText } from '../shared/localization'
import { useEffect, useRef, useState } from 'react'
import {
  defaultDictationKey,
  dictationShortcut,
  recordDictationKey,
  shortcutConflict,
} from '../shared/dictationShortcut'
import { pref, set, useHQ } from '../store'
import { Row, Select } from './ui'

export function DictationShortcut({ mac }: { mac: boolean }) {
  const stored = useHQ((s) => s.prefs.dictationKey)
  const shortcut = dictationShortcut(stored, mac)
  const [recording, record] = useState(false)
  const [warning, warn] = useState('')
  const focus = useRef(false)
  useEffect(() => {
    if (!recording) {
      if (focus.current)
        document.querySelector<HTMLSelectElement>(`select[aria-label="${CSS.escape(uiText('Dictation shortcut'))}"]`)?.focus()
      focus.current = false
      return
    }
    // Keep menu commands from firing while the user is trying a combination.
    set({ recordingShortcut: true })
    const cancel = () => record(false)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      set({ recordingShortcut: undefined })
    }
  }, [recording])
  const options: [string, string][] = [
    ['', 'Off'],
    ...(mac ? [[defaultDictationKey, '⇧ ⌘ D (Default)'] as [string, string]] : []),
    ['KeyD', mac ? '⌃ ⌘ D' : 'Ctrl Alt D'],
  ]
  if (shortcut && !options.some(([id]) => id === shortcut.value))
    options.push([shortcut.value, shortcut.display])
  if (mac) options.push(['record', 'Record shortcut…'])
  const conflict = shortcut && shortcutConflict(shortcut)
  function finish(value?: string) {
    if (value !== undefined) pref({ dictationKey: value })
    focus.current = true
    record(false)
  }
  return (
    <Row
      detail={
        recording ? (
          <span role="status">
            {warning || 'Press a shortcut with Command, Control or Option. Escape cancels.'}
          </span>
        ) : conflict ? (
          uiText('Already used for %@. Choose another shortcut.').replace('%@', () => uiText(conflict))
        ) : (
          uiText("Press once to dictate and again to finish. The text stays in your draft.")
        )
      }
      right={
        recording ? (
          <button
            autoFocus
            className="secondary"
            data-recording-shortcut
            onClick={() => finish()}
            onBlur={() => record(false)}
            onKeyDown={(event) => {
              if (event.key === 'Tab') return
              event.preventDefault()
              event.stopPropagation()
              if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') return finish()
              if (
                event.repeat ||
                event.nativeEvent.isComposing ||
                ['Meta', 'Alt', 'Control', 'Shift'].includes(event.key)
              )
                return
              const candidate = recordDictationKey(event)
              if (!candidate)
                return warn('Include Command, Control or Option with a letter, number or symbol.')
              const conflict = shortcutConflict(candidate)
              if (conflict) return warn(uiText('Already used for %@. Choose another shortcut.').replace('%@', () => uiText(conflict)))
              finish(candidate.value)
            }}
          >
            {uiText("Cancel")}
          </button>
        ) : (
          <Select
            label={uiText("Dictation shortcut")}
            value={shortcut?.value || ''}
            options={options}
            change={(value) => {
              if (mac && value === 'record') {
                warn('')
                record(true)
              } else pref({ dictationKey: value })
            }}
          />
        )
      }
    >
      {uiText("Dictation shortcut")}
    </Row>
  )
}
