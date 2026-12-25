import { useCallback, useEffect, type RefObject } from 'react'
import { uiText } from '../shared/localization'

/** Marks the first result of a page's search and opens it with Return, as pressing it would. */
export function useFirstMatch(root: RefObject<HTMLElement | null>, query: string, selector: string) {
  const active = !!query.trim()
  const first = useCallback(
    () =>
      Array.from(root.current?.querySelectorAll<HTMLElement>(selector) ?? []).find(
        (el) =>
          !el.matches(':disabled,[aria-disabled="true"]') &&
          !el.closest('[inert]') &&
          el.checkVisibility({ visibilityProperty: true }),
      ),
    [root, selector],
  )
  useEffect(() => {
    const box = root.current
    if (!active || !box) return
    let marked: HTMLElement | undefined
    const hint = uiText('First result. Press Return to open.')
    const clear = () => {
      if (!marked) return
      marked.removeAttribute('data-first-match')
      if (marked.getAttribute('aria-description') === hint) marked.removeAttribute('aria-description')
      marked = undefined
    }
    const mark = () => {
      const next = first()
      if (next === marked) return
      clear()
      if (!next) return
      marked = next
      next.setAttribute('data-first-match', '')
      // A row that already says something about itself keeps its words.
      if (!next.hasAttribute('aria-description')) next.setAttribute('aria-description', hint)
    }
    mark()
    // Results arrive and leave without this component drawing again.
    const watch = new MutationObserver(mark)
    watch.observe(box, { childList: true, subtree: true })
    return () => {
      watch.disconnect()
      clear()
    }
  }, [active, first, root])
  return useCallback(() => {
    if (active) first()?.click()
  }, [active, first])
}

/** Return in a search field, but not the Return that ends a word being composed. */
export const onReturn = (open: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)
    return
  e.preventDefault()
  open()
}
