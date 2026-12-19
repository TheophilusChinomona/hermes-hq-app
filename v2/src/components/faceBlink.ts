import { displayIdle, resumedInteraction, windowHidden, onVisibilityChange, offVisibilityChange } from '../windowVisibility'
// Keep the idle 5.1 s rhythm without asking Chromium to animate an unchanged
// SVG transform throughout the 4.743 s between blinks. One clock serves all
// visible faces. Activity animations still belong to the face's own pose.
const visible = new Set<Element>()
const observed = new WeakSet<Element>()
let observer: IntersectionObserver | undefined
let timer: ReturnType<typeof setInterval> | undefined
let motion: MediaQueryList
let mounted = 0
let rotation = 0

function paused() {
  return !visible.size || windowHidden() || !document.hasFocus() || motion.matches || displayIdle()
}

function blink() {
  if (paused()) return schedule()
  // The active conversation keeps its rhythm. Rotate decorative blinks
  // through the rest of the sidebar so the work stays bounded on long lists.
  const others: Element[] = []
  for (const face of visible) {
    if (face.closest('[inert],[hidden]')) continue
    if (face.closest('.bot-entry:not(.selected)')) others.push(face)
    else face.setAttribute('data-blink', '')
  }
  if (others.length) others[rotation++ % others.length].setAttribute('data-blink', '')
}

function schedule() {
  if (paused()) {
    clearInterval(timer)
    timer = undefined
    for (const face of visible) face.removeAttribute('data-blink')
  } else if (!timer) {
    blink()
    timer = setInterval(blink, 5100)
  }
}

function end(event: Event) {
  if ((event as AnimationEvent).animationName === 'blink')
    (event.currentTarget as Element).removeAttribute('data-blink')
}

export function observeBlink(face: SVGSVGElement | null) {
  if (!face) return
  if (!observer) {
    motion = matchMedia('(prefers-reduced-motion: reduce)')
    motion.addEventListener('change', schedule)
    window.addEventListener('focus', schedule)
    window.addEventListener('blur', schedule)
    onVisibilityChange(schedule)
    document.addEventListener(resumedInteraction, schedule)
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!observed.has(entry.target)) continue
        if (entry.isIntersecting && entry.target.isConnected) visible.add(entry.target)
        else {
          visible.delete(entry.target)
          entry.target.removeAttribute('data-blink')
        }
      }
      schedule()
    })
  }
  mounted++
  observed.add(face)
  observer.observe(face)
  face.addEventListener('animationend', end)
  return () => {
    observer?.unobserve(face)
    observed.delete(face)
    visible.delete(face)
    face.removeAttribute('data-blink')
    face.removeEventListener('animationend', end)
    if (!--mounted) {
      observer?.disconnect()
      observer = undefined
      motion.removeEventListener('change', schedule)
      window.removeEventListener('focus', schedule)
      window.removeEventListener('blur', schedule)
      offVisibilityChange(schedule)
      document.removeEventListener(resumedInteraction, schedule)
    }
    if (!visible.size) schedule()
  }
}
