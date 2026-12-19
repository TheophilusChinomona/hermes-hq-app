import { windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
import type { DiagramColors } from '../shared/diagram'

let snapshot: DiagramColors | undefined
let observer: MutationObserver | undefined
const listeners = new Set<() => void>()

function read() {
  const style = getComputedStyle(document.documentElement)
  const ctx = document.createElement('canvas').getContext('2d')!
  function color(name: string) {
    ctx.fillStyle = '#777'
    ctx.fillStyle = style.getPropertyValue(name).trim()
    return ctx.fillStyle
  }
  return { bg: color('--surface'), fg: color('--text'), line: color('--muted'), accent: color('--blue') }
}

export function diagramTheme() {
  if (windowHidden()) return undefined
  return (snapshot ??= read())
}

function refresh() {
  const next = windowHidden() ? undefined : read()
  if (JSON.stringify(snapshot) === JSON.stringify(next)) return
  snapshot = next
  for (const listener of listeners) listener()
}

export function observeTheme(listener: () => void) {
  if (!observer) {
    observer = new MutationObserver(refresh)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-contrast', 'style'],
    })
    onVisibilityChange(refresh)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    observer?.disconnect()
    observer = snapshot = undefined
    offVisibilityChange(refresh)
  }
}
