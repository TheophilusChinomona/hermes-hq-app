import { useEffect, useLayoutEffect, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { uiText } from '../shared/localization'
import { ownPrompts, pastPromptsKey, pastRest } from '../shared/pastPrompts'
import { acceptsPast, acceptsSuggestion, offeredSuggestion } from '../shared/promptSuggestion'
import type { Thread } from '../shared/types'
import { get, setDraft, update, useHQ } from '../store'
import './composerGhost.css'

function usePast(t: Thread, key: string, enabled: boolean) {
  const [saved, save] = useState<{ profile: string; list: string[] }>()
  const [cleared, clear] = useState(0)
  useEffect(() => {
    const forget = () => clear((n) => n + 1)
    window.addEventListener('hq-past-prompts', forget)
    return () => window.removeEventListener('hq-past-prompts', forget)
  }, [])
  const loaded = !!t.sid && !t.loading && !t.running && !t.cachedAt
  useEffect(() => {
    if (!enabled || !loaded) return
    let current = true
    const add = ownPrompts(get().threads[key]?.rows ?? [])
    window.hq.call('promptHistory', { profile: t.profile, add }).then(
      (list) => { if (current) save({ profile: t.profile, list }) },
      () => { if (current) save(undefined) },
    )
    return () => { current = false }
  }, [enabled, loaded, key, t.profile, t.sid, cleared])
  return enabled && saved?.profile === t.profile ? saved.list : []
}

/** The faint text in an empty or half-typed draft. Both kinds only fill the draft. */
export function useComposerGhost(
  t: Thread,
  key: string,
  input: RefObject<HTMLTextAreaElement | null>,
  cursor: number,
  enabled: boolean,
) {
  const past = usePast(t, key, useHQ((s) => s.prefs.appearance[pastPromptsKey]) !== false && enabled)
  const [hidden, hide] = useState<string>()
  const suggestion = enabled ? offeredSuggestion(t) : undefined
  const rest = enabled && cursor === t.draft.length && hidden !== key + t.draft ? pastRest(past, t.draft) : undefined
  const [box, place] = useState<{ left: number; top: number; width: number; height: number; font: string; padding: string }>()
  useLayoutEffect(() => {
    const field = input.current
    if (!rest || !field) return
    const { font, padding } = getComputedStyle(field)
    place({ left: field.offsetLeft, top: field.offsetTop, width: field.clientWidth, height: field.clientHeight, font, padding })
  }, [rest, t.draft, input])
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!suggestion && !rest) return false
    const press = { key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }
    const field = e.currentTarget
    if (e.key === 'Escape') {
      if (suggestion) update(key, (old) => ({ ...old, suggestion: old.suggestion && { ...old.suggestion, dismissed: true } }))
      else hide(key + t.draft)
    } else if (suggestion && acceptsSuggestion(press)) setDraft(suggestion, key)
    else if (rest && acceptsPast(press) && field.selectionStart === field.selectionEnd && field.selectionEnd === field.value.length && field.value === t.draft)
      setDraft(t.draft + rest, key)
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const view: ReactNode = suggestion ? (
    <kbd className="ghost-key" aria-hidden="true">Tab</kbd>
  ) : rest && box ? (
    <div className="composer-ghost" aria-hidden="true" style={box}>
      <span>{t.draft}</span>{rest}
    </div>
  ) : undefined
  return {
    keyDown,
    view,
    placeholder: suggestion,
    aria: suggestion
      ? { 'aria-description': uiText('Suggested message: %@. Press Tab to use it.').replace('%@', () => suggestion) }
      : rest
        ? { 'aria-description': uiText('Past message: %@. Press Right Arrow to use it.').replace('%@', () => t.draft + rest) }
        : {},
  }
}
