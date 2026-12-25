import { useEffect, useRef, useState, type RefObject } from 'react'

/** Return in a search field opens the first listed match, once the list answers for the words typed. */
export function useOpenFirst(
  root: RefObject<HTMLElement | null>,
  text: string,
  rows: string,
  state: 'ready' | 'searching' | 'done',
) {
  const wanted = useRef<string>(undefined)
  const [, ask] = useState(0)
  useEffect(() => {
    if (wanted.current === undefined) return
    // Typing on, or moving to another control, is a change of mind.
    if (wanted.current !== text || !(document.activeElement instanceof HTMLInputElement)) {
      wanted.current = undefined
      return
    }
    if (state === 'searching') return
    const row = [...(root.current?.querySelectorAll<HTMLElement>(rows) ?? [])].find((item) =>
      item.checkVisibility(),
    )
    if (row || state === 'done') wanted.current = undefined
    row?.click()
  })
  return () => {
    if (!text) return
    wanted.current = text
    ask((n) => n + 1)
  }
}
