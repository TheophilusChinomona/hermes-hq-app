import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { GroupFace } from './components/Sidebar'
import { get, useHQ } from './store'
import type { Bot } from './shared/types'

const size = 128,
  atOnce = 20
/** Everything that changes a Bot's drawing. A group shows its first two members. */
export function faceKey(bot: Bot, bots: readonly Bot[]) {
  const look = (b: Bot) => [b.shape, b.color, b.image, b.head]
  return JSON.stringify([
    look(bot),
    bot.members && !bot.image
      ? bots
          .filter((b) => bot.members!.includes(b.id))
          .slice(0, 2)
          .map(look)
      : [],
  ])
}

// An SVG drawn as a picture can't read the page's colors, so write them in.
const colors = ['fill', 'stroke', 'color', 'stop-color']
function freestanding(face: SVGSVGElement) {
  const copy = face.cloneNode(true) as SVGSVGElement
  const from = [face, ...face.querySelectorAll<SVGElement>('*')],
    to = [copy, ...copy.querySelectorAll<SVGElement>('*')]
  from.forEach((element, i) => {
    if (element !== face && !/var\(|currentColor|color-mix/.test((element.cloneNode() as Element).outerHTML))
      return
    const style = getComputedStyle(element)
    for (const name of colors) to[i].style.setProperty(name, style.getPropertyValue(name))
  })
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  // A tilted shape reaches past its square. The page shows that part, a picture would cut it off.
  const { width, height } = face.viewBox.baseVal
  copy.setAttribute('viewBox', [-width / 16, -height / 16, width * 1.125, height * 1.125].join(' '))
  return new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' })
}
async function picture(source: string | Blob) {
  const image = new Image()
  if (typeof source === 'string') {
    image.src = source
    await image.decode()
    return image
  }
  // Chromium keeps a picture from a data URL, with its whole document, after it is drawn. One from a Blob is let go.
  const url = URL.createObjectURL(source)
  try {
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}
async function draw(bot: Bot) {
  const area = document.createElement('div')
  area.setAttribute('aria-hidden', 'true')
  area.inert = true
  area.style.cssText = `position:fixed;left:-${size * 2}px;top:0;width:${size}px;height:${size}px;pointer-events:none;contain:strict`
  document.body.append(area)
  const root = createRoot(area)
  try {
    flushSync(() => root.render(<GroupFace bot={bot} size={size} still />))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const context = canvas.getContext('2d')!
    const at = area.getBoundingClientRect()
    const parts = [...area.querySelectorAll<HTMLImageElement | SVGSVGElement>('.face')].map((face) => {
      const box = face.getBoundingClientRect()
      return {
        photo: face instanceof HTMLImageElement,
        source: face instanceof HTMLImageElement ? face.src : freestanding(face),
        x: box.x - at.x,
        y: box.y - at.y,
        width: box.width,
        height: box.height,
      }
    })
    for (const { photo, source, x, y, width, height } of parts) {
      const image = await picture(source)
      context.save()
      if (photo) {
        context.beginPath()
        context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
        context.clip()
      }
      context.drawImage(image, x, y, width, height)
      context.restore()
    }
    return parts.length ? canvas.toDataURL('image/png') : null
  } finally {
    root.unmount()
    area.remove()
  }
}

/** Keeps each Bot's face ready for its alerts, including the ones sent after this window closes. */
export function startAlertFaces() {
  const sent = new Map<string, string>()
  let timer: number | undefined,
    idle: number | undefined,
    stopped = false,
    busy = false
  function later(wait = 1500) {
    if (stopped || timer !== undefined || idle !== undefined || busy) return
    timer = window.setTimeout(() => {
      timer = undefined
      idle = requestIdleCallback(
        () => {
          idle = undefined
          void update()
        },
        { timeout: 5000 },
      )
    }, wait)
  }
  async function update() {
    busy = true
    const { bots } = get()
    const known = new Set(bots.map((bot) => bot.id))
    const faces: { profile: string; png: string | null }[] = []
    for (const id of sent.keys())
      if (!known.has(id)) {
        sent.delete(id)
        faces.push({ profile: id, png: null })
      }
    let more = false
    for (const bot of bots) {
      const key = faceKey(bot, bots)
      if (sent.get(bot.id) === key) continue
      if (faces.length >= atOnce) {
        more = true
        break
      }
      sent.set(bot.id, key)
      // One face per quiet moment, so drawing never holds up a scroll.
      await new Promise((next) => requestIdleCallback(next, { timeout: 5000 }))
      if (stopped) return
      // A photo that can't be read leaves the alert without a face.
      const png = await draw(bot).catch(() => null)
      if (stopped) return
      faces.push({ profile: bot.id, png })
    }
    if (faces.length) await window.hq.call('alertFaces', { faces }).catch(() => {})
    busy = false
    if (more || get().bots !== bots) later(200)
  }
  const stop = useHQ.subscribe((state, old) => {
    if (state.bots !== old.bots) later()
  })
  later()
  return () => {
    stopped = true
    stop()
    clearTimeout(timer)
    if (idle !== undefined) cancelIdleCallback(idle)
  }
}
