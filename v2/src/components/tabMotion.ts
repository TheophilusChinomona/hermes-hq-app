import { duration, navigationArt, type HQPlace } from '../navigationArt'
import type { MouseEvent } from 'react'

const active = new WeakMap<Element, () => void>()

export function playTabMotion(event: MouseEvent<HTMLDivElement>) {
  const rail = event.currentTarget
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-place]')
  const svg = button?.querySelector<SVGSVGElement>('svg:not(.tab-motion)')
  const id = svg?.dataset.hqIcon as HQPlace | undefined
  if (!button || !svg || !id) return
  active.get(rail)?.()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  if (reduced.matches) return

  // Play on a copy so a re-render, interrupted selection or retap can always
  // restore the original art, including any running status, in one step.
  const art = svg.cloneNode(true) as SVGSVGElement
  art.classList.add('tab-motion')
  art.style.overflow = 'visible'
  art.style.pointerEvents = 'none'
  const groups = Array.from(art.querySelectorAll('g'), (group) => {
    const paths = group.querySelectorAll('path')
    return {
      solid: group.dataset.solid === 'true',
      paths,
      lastD: Array.from(paths, (p) => p.getAttribute('d') ?? ''),
      lastTransform: Array.from(paths, (p) => p.getAttribute('transform') ?? ''),
    }
  })
  svg.style.display = 'none'
  svg.after(art)
  let request = 0
  const stop = () => {
    cancelAnimationFrame(request)
    art.remove()
    svg.style.removeProperty('display')
    reduced.removeEventListener('change', stop)
    active.delete(rail)
  }
  active.set(rail, stop)
  reduced.addEventListener('change', stop)
  let start: number | undefined
  const draw = (now: number) => {
    start ??= now
    const t = (now - start) / 1000
    if (!art.isConnected || t >= duration) return stop()
    for (const { solid, paths, lastD, lastTransform } of groups) {
      navigationArt(id, solid, t / duration).forEach(({ d, transform }, i) => {
        if (lastD[i] !== d) {
          paths[i].setAttribute('d', d)
          lastD[i] = d
        }
        if (lastTransform[i] !== transform) {
          paths[i].setAttribute('transform', transform)
          lastTransform[i] = transform
        }
      })
    }
    request = requestAnimationFrame(draw)
  }
  request = requestAnimationFrame(draw)
}
