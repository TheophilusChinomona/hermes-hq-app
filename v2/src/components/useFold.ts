import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

type Reading = { long: boolean; hidden: number }

/** Opens a folded block that holds this node, before anything measures where the node is. */
export function unfold(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  element?.closest('.folded')?.dispatchEvent(new Event('hq-unfold'))
}

/** Folds a block taller than `limit`. `hidden` counts the lines the fold covers. A block too `short` to
 * ever fold is never measured, so a long history opens as fast as before. */
export function useFold<T extends HTMLElement>(
  text: string,
  limit: (style: CSSStyleDeclaration, line: number) => number,
  { show = false, short = false }: { show?: boolean; short?: boolean } = {},
) {
  const root = useRef<T>(null)
  const [opened, open] = useState(false)
  const [{ long, hidden }, measure] = useState<Reading>({ long: false, hidden: 0 })
  const folded = long && !opened && !show
  useLayoutEffect(() => {
    const element = root.current
    if (!element || short) return measure((old) => (old.long ? { long: false, hidden: 0 } : old))
    const check = () => {
      if (!element.clientWidth) return
      const style = getComputedStyle(element)
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5
      const max = limit(style, line)
      // The full height, whether or not the fold is drawn.
      const height = element.scrollHeight
      // A line under the last half of the fade counts as covered.
      const text = height - parseFloat(style.paddingBottom || '0')
      const next = { long: height > max + 1, hidden: Math.max(1, Math.ceil((text - max + 14) / line)) }
      measure((old) => (old.long === next.long && old.hidden === next.hidden ? old : next))
    }
    check()
    const observer = new ResizeObserver(check)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, short])
  useLayoutEffect(() => {
    const element = root.current
    if (!element || !folded) return
    const reveal = () => flushSync(() => open(true))
    // Tabbing to a covered link, or finding a word under the fold, scrolls the clipped box.
    const scrolled = () => {
      if (!element.scrollTop) return
      element.scrollTop = 0
      open(true)
    }
    element.addEventListener('hq-unfold', reveal)
    element.addEventListener('scroll', scrolled)
    return () => {
      element.removeEventListener('hq-unfold', reveal)
      element.removeEventListener('scroll', scrolled)
    }
  }, [folded])
  return { root, long: long && !show, folded, hidden, toggle: () => open(folded) }
}
