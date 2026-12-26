import type { KeyboardEvent, RefObject } from 'react'
import { acceptsPromptSuggestion, dismissPromptSuggestion } from '../../vendor/hermes/prompt-suggestion'
import { uiText } from '../shared/localization'
import { offeredSuggestion, suggestMessageKey } from '../shared/promptSuggestion'
import { setDraft, update, useHQ } from '../store'
import './promptSuggestion.css'

/** Hermes' guess at the next message, shown in the empty message box. It fills the draft and never sends. */
export function usePromptSuggestion(
  key: string,
  input: RefObject<HTMLTextAreaElement | null>,
  enabled: boolean,
) {
  const text = useHQ((s) =>
    enabled && s.prefs.appearance[suggestMessageKey] === true ? offeredSuggestion(s.threads[key]) : undefined,
  )
  function accept() {
    const field = input.current
    if (!text || !field) return
    field.focus()
    // Chromium's editing command keeps undo working (setDraft alone does not).
    if (!document.execCommand('insertText', false, text)) setDraft(text, key)
  }
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!text) return false
    const { key: name, altKey, ctrlKey, metaKey, shiftKey } = e
    if (name === 'Escape')
      update(key, (t) => ({ ...t, suggestion: t.suggestion && dismissPromptSuggestion(t.suggestion) }))
    else if (
      acceptsPromptSuggestion({
        key: name,
        altKey,
        ctrlKey,
        metaKey,
        shiftKey,
        isComposing: e.nativeEvent.isComposing,
      })
    )
      accept()
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  return {
    keyDown,
    field: text
      ? {
          className: 'suggesting',
          'aria-description': uiText('Suggested message: %@. Press Tab to use it.').replace('%@', () => text),
        }
      : {},
    view: text ? (
      <div className="prompt-suggestion" key={text}>
        <span className="ellipsis" aria-hidden="true">
          {text}
        </span>
        <button
          type="button"
          tabIndex={-1}
          aria-label={uiText('Use suggestion')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={accept}
        >
          Tab
        </button>
      </div>
    ) : undefined,
  }
}
