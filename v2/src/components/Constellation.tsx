import { uiText } from '../shared/localization'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Maximize, Minus, Plus } from 'lucide-react'
import { constellation, moveCamera, nearest, project, tones, type Camera, type Point } from '../shared/constellation'
import type { Ops } from '../shared/types'
import { Button, Select, useMedia } from './ui'

const origin = { x: 0, y: 0 }
function gesture(points: Map<number, Point>) {
  const [a, b] = points.values()
  if (!b) return { ...a, span: 0 }
  return { x: (a.x+b.x)/2, y: (a.y+b.y)/2, span: Math.hypot(a.x-b.x, a.y-b.y) }
}

export function Constellation({ graph, selected, open }: {
  graph: Ops['learningGraph'][1]; selected?: string; open: (id: string) => void
}) {
  const { stars, clusters, edges, extent } = useMemo(() => constellation(graph), [graph])
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, resize] = useState({ width: 0, height: 0 })
  const [view, setView] = useState<Camera>()
  const [hover, show] = useState('')
  const [framed, frame] = useState('')
  const reduced = useMedia('(prefers-reduced-motion: reduce)')
  const points = useRef(new Map<number, Point>()).current
  const drag = useRef({ at: 0, distance: 0, dx: 0, dy: 0 })
  const animation = useRef(0)
  const tap = useRef(0)
  const span = Math.max(1, Math.min(size.width - 104, size.height - 60))
  const fit = Math.min(2.5, span / (extent * 2))
  const camera = view ?? { ...origin, scale: fit }
  function stop() {
    cancelAnimationFrame(animation.current)
    clearTimeout(tap.current)
    tap.current = 0
  }
  function focus(name = '') {
    stop()
    const group = clusters.find(g => g.name === name)
    frame(group?.name ?? '')
    setView(group ? { x: group.x, y: group.y, scale: Math.min(12, span / (2 * group.radius)) } : undefined)
  }
  function move(from: Point, to: Point, factor = 1) {
    setView(old => moveCamera(old ?? { ...origin, scale: fit }, from, to, factor, fit, extent))
  }
  function local(event: { clientX: number; clientY: number }) {
    const rect = canvas.current!.getBoundingClientRect()
    return { x: event.clientX - rect.left - rect.width/2, y: event.clientY - rect.top - rect.height/2 }
  }
  function world(point: Point) {
    return { x: camera.x + point.x / camera.scale, y: camera.y + point.y / camera.scale }
  }
  useLayoutEffect(() => {
    const element = canvas.current!
    const observer = new ResizeObserver(() => resize({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const element = canvas.current!
    function zoom(event: WheelEvent) {
      event.preventDefault()
      stop()
      const at = local(event)
      move(at, at, Math.exp(-event.deltaY * (event.ctrlKey ? 0.012 : 0.003)))
    }
    element.addEventListener('wheel', zoom, { passive: false })
    return () => element.removeEventListener('wheel', zoom)
  }, [fit, extent])
  useLayoutEffect(() => {
    focus()
    show('')
    return stop
  }, [graph])
  useLayoutEffect(() => {
    const element = canvas.current!
    const ctx = element.getContext('2d')
    if (!ctx || !size.width) return
    const { width, height } = size
    const ratio = window.devicePixelRatio
    element.width = width * ratio
    element.height = height * ratio
    const draw = () => {
      const style = getComputedStyle(element)
      const colors = [...element.parentElement!.querySelectorAll('.star-tone')].map(el => getComputedStyle(el).color)
      ctx.setTransform(ratio, 0, 0, ratio, width*ratio/2, height*ratio/2)
      ctx.clearRect(-width/2, -height/2, width, height)
      const line = style.getPropertyValue('--strong')
      ctx.strokeStyle = line
      ctx.beginPath()
      for (const edge of edges) {
        const a = project(edge.from, camera), b = project(edge.to, camera)
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
      }
      ctx.stroke()
      ctx.font = style.font
      ctx.textAlign = 'center'
      for (const [index, group] of clusters.entries()) {
        const p = project(group, camera)
        ctx.fillStyle = colors[index % colors.length]
        ctx.fillText(group.name, p.x, p.y + group.radius * camera.scale + 14, 108)
      }
      for (const star of stars) {
        const p = project(star, camera)
        if (Math.abs(p.x) > width/2+12 || Math.abs(p.y) > height/2+12) continue
        const radius = Math.max(2.5, Math.min(10, star.radius * Math.sqrt(camera.scale)))
        ctx.fillStyle = colors[star.cluster % colors.length]
        ctx.beginPath()
        ctx.arc(p.x, p.y, radius, 0, 2*Math.PI)
        ctx.fill()
        if (star.node.pinned || star.node.id === selected || star.node.id === hover) {
          ctx.strokeStyle = star.node.pinned ? ctx.fillStyle : style.color
          ctx.beginPath()
          ctx.arc(p.x, p.y, radius + 3, 0, 2*Math.PI)
          ctx.stroke()
        }
      }
    }
    draw()
    const observer = new MutationObserver(draw)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme','data-contrast','style'] })
    return () => observer.disconnect()
  }, [size, view, graph, hover, selected])
  function release(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!points.delete(event.pointerId) || points.size || event.type === 'pointercancel') return
    const { dx, dy, at, distance } = drag.current
    if (distance < 5) {
      const point = world(local(event))
      const star = nearest(stars, point, 22/camera.scale)
      if (tap.current) {
        clearTimeout(tap.current)
        tap.current = 0
        const cluster = nearest(clusters, point, Infinity)
        focus(framed ? '' : cluster?.name)
      } else {
        tap.current = window.setTimeout(() => {
          tap.current = 0
          if (star) open(star.node.id)
        }, 250)
      }
    } else if (!reduced && event.timeStamp-at < 90 && Math.hypot(dx,dy) > 0.25) {
      const start = performance.now()
      let previous = 0
      function glide(now: number) {
        const progress = 1 - (1 - Math.min(1, (now-start)/420)) ** 3
        const amount = 140 * (progress-previous)
        move(origin, { x: dx * amount, y: dy * amount })
        previous = progress
        if (progress < 1) animation.current = requestAnimationFrame(glide)
      }
      animation.current = requestAnimationFrame(glide)
    }
  }
  const visible = stars.filter(s => {
    const p = project(s, camera)
    return Math.abs(p.x) < size.width/2 && Math.abs(p.y) < size.height/2
  })
  return <div className="star-map" role="group" aria-label={uiText("Connected records")}>
    <div className="star-controls">
      <Select label={uiText("Zoom to category")} value={framed} change={focus}
        options={[['', uiText("All categories")], ...clusters.map(c => [c.name, c.name + ' · ' + c.count] as [string,string])]} />
      <Button plain icon={Minus} label={uiText("Zoom out")} onClick={() => move(origin, origin, 0.75)} />
      <Button plain icon={Plus} label={uiText("Zoom in")} onClick={() => move(origin, origin, 1.4)} />
      <Button plain icon={Maximize} label={uiText("Fit all records")} onClick={() => focus()} />
    </div>
    <div className="star-stage">
      {tones.map(tone => <span key={tone} data-hq-tone={tone} className="star-tone" />)}
      <canvas ref={canvas} tabIndex={0} aria-label={uiText("Star Map. Arrow keys pan, plus and minus zoom, Home fits all records.")}
        onKeyDown={e => {
          const pan: Record<string, Point> = { ArrowUp:{x:0,y:40}, ArrowDown:{x:0,y:-40}, ArrowRight:{x:-40,y:0}, ArrowLeft:{x:40,y:0} }
          if (pan[e.key]) move(origin,pan[e.key])
          else if (e.key === 'Home') focus()
          else if (['+', '=', '-'].includes(e.key)) move(origin, origin, e.key === '-' ? 0.75 : 1.4)
          else return
          e.preventDefault()
        }}
        onPointerDown={e => {
          if (e.button !== 0) return
          cancelAnimationFrame(animation.current)
          e.currentTarget.setPointerCapture(e.pointerId)
          points.set(e.pointerId, local(e))
          drag.current = { at:e.timeStamp, distance:points.size > 1 ? 5 : 0, dx:0, dy:0 }
        }}
        onPointerMove={e => {
          const point = local(e)
          if (!points.has(e.pointerId)) {
            show(nearest(stars, world(point), 22/camera.scale)?.node.id ?? '')
            return
          }
          const from = gesture(points)
          points.set(e.pointerId, point)
          const to = gesture(points)
          const dt = Math.max(8, e.timeStamp - drag.current.at)
          const dx = to.x-from.x, dy = to.y-from.y
          drag.current = { at:e.timeStamp, distance:drag.current.distance + Math.hypot(dx,dy), dx:dx/dt, dy:dy/dt }
          if (drag.current.distance >= 5) {
            stop()
            show('')
            move(from, to, from.span && to.span ? to.span/from.span : 1)
          }
        }}
        onPointerUp={release} onPointerCancel={release} onPointerLeave={() => show('')} />
      {visible.length <= 80 && visible.map(star => {
        const p = project(star, camera)
        return <button key={star.node.id} className="star-target" aria-label={star.node.label}
          style={{left:size.width/2+p.x,top:size.height/2+p.y}}
          onFocus={() => show(star.node.id)} onBlur={() => show('')} onClick={() => open(star.node.id)} />
      })}
    </div>
    <small className="ellipsis">{stars.find(s => s.node.id === hover)?.node.label ||
      'Drag to pan. Pinch or scroll to zoom. Double-click a category to fit it.'}</small>
  </div>
}
