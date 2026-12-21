import type { HeadTheme } from '../hq/heads/head'
import { routines } from '../hq/heads/motion'
import type { FaceActivity } from '../shared/faceActivity'
import { onVisibilityChange, offVisibilityChange, windowHidden } from '../windowVisibility'

// Remember the last presented pose across a tool change, including the return
// to idle. The same SVG can be recycled for a different Bot without a bridge.
const outgoing = new WeakMap<SVGSVGElement, { seed: number; theme: HeadTheme; frames: Keyframe[] }>()

function pose(element: Element) {
  const { transform, opacity } = getComputedStyle(element)
  return { transform, opacity }
}

export function playHQFace(face: SVGSVGElement, activity: FaceActivity | undefined, seed: number, theme: HeadTheme) {
  const parts = Array.from(face.querySelectorAll(theme === 'hq' ? '.dh-body, .dh-face > rect' : '.dh-body, .dh-face, .dh-slits'))
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const previous = outgoing.get(face)
  const from = previous?.seed === seed && previous.theme === theme && previous.frames.length === parts.length ? previous.frames : undefined
  outgoing.delete(face)
  let playing: Animation[] = []
  function cancel() {
    for (const animation of playing) {
      animation.onfinish = null
      animation.cancel()
    }
    playing = []
  }
  function stop() {
    if (!motion.matches && face.isConnected) outgoing.set(face, { seed, theme, frames: parts.map(pose) })
    cancel()
  }
  if (!activity) {
    if (from && !motion.matches) {
      const idle = parts.map(pose)
      playing = parts.map((part, i) => part.animate([from[i], idle[i]], { duration: 240, easing: 'ease-in-out' }))
      motion.addEventListener('change', cancel, { once: true })
      playing[0].onfinish = () => motion.removeEventListener('change', cancel)
    }
    return () => {
      motion.removeEventListener('change', cancel)
      stop()
    }
  }

  const next = routines(activity, seed, theme)
  const once = activity === 'success' || activity === 'failure'
  function play(bridge?: Keyframe[]) {
    cancel()
    const { duration, tracks } = next()
    playing = parts.map((part, i) => {
      const track = tracks[i]
      // Blend into the moving trajectory during its first 240 ms. Reactions
      // start faster so the initial hop or flinch remains visible.
      const skip = once ? 3 : 7
      const keys = bridge ? [
        { ...bridge[i], offset: 0, easing: 'ease-in-out' },
        { ...track[skip], offset: skip / (track.length - 1) },
        ...track.slice(skip + 1),
      ] : track
      return part.animate(keys, { duration, fill: 'forwards' })
    })
    if (!once) playing[0].onfinish = sync
  }

  let disposed = false
  let visible = false
  function sync() {
    if (disposed || motion.matches) return cancel()
    const paused = !visible || windowHidden() || !!face.closest('[inert],[hidden]')
    face.toggleAttribute('data-paused', paused)
    if (!paused && (!playing.length || (!once && playing[0].playState === 'finished'))) play()
    for (const animation of playing) {
      if (paused && animation.playState === 'running') animation.pause()
      if (!paused && animation.playState === 'paused') animation.play()
    }
  }
  // IntersectionObserver runs after paint. Hold the outgoing pose at time
  // zero until it confirms visibility, including during a rapid tool change.
  if (from && !motion.matches) {
    play(from)
    sync()
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    sync()
  })
  observer.observe(face)
  const hidden = new MutationObserver(sync)
  for (let node: Element | null = face; node; node = node.parentElement) {
    hidden.observe(node, { attributeFilter: ['inert', 'hidden'] })
  }
  motion.addEventListener('change', sync)
  onVisibilityChange(sync)
  return () => {
    disposed = true
    face.removeAttribute('data-paused')
    observer.disconnect()
    hidden.disconnect()
    offVisibilityChange(sync)
    motion.removeEventListener('change', sync)
    stop()
  }
}
