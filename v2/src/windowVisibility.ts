// On macOS a window may be minimized while Chromium still reports a
// focused, visible document. Either signal is sufficient to suspend display work.
let presented = true
const nativeChange = 'hq-window-visibility'
let lastInteraction = Date.now()
export const resumedInteraction = 'hq-window-active'

export function displayIdle() {
  return Date.now() - lastInteraction >= 60_000
}

function activity() {
  const idle = displayIdle()
  lastInteraction = Date.now()
  if (idle && !windowHidden()) document.dispatchEvent(new Event(resumedInteraction))
}

export function bindWindowVisibility() {
  const events = ['pointerdown', 'keydown', 'wheel', 'input', 'pointerover']
  for (const event of events) document.addEventListener(event, activity, { capture: true, passive: true })
  window.addEventListener('focus', activity)
  const off = window.hq?.viewerVisible?.((visible) => {
    if (presented === visible) return
    presented = visible
    document.documentElement.toggleAttribute('data-window-hidden', !visible)
    if (visible) lastInteraction = Date.now()
    document.dispatchEvent(new Event(nativeChange))
  })
  return () => {
    off?.()
    presented = true
    document.documentElement.removeAttribute('data-window-hidden')
    window.removeEventListener('focus', activity)
    for (const event of events) document.removeEventListener(event, activity, true)
  }
}

export function windowHidden() {
  return !presented || document.hidden || document.visibilityState === 'hidden'
}

export function onVisibilityChange(listener: () => void) {
  document.addEventListener('visibilitychange', listener)
  document.addEventListener(nativeChange, listener)
}

export function offVisibilityChange(listener: () => void) {
  document.removeEventListener('visibilitychange', listener)
  document.removeEventListener(nativeChange, listener)
}
