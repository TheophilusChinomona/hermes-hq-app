import { useLayoutEffect, useRef, useState, type HTMLAttributes, type PointerEvent } from 'react'

type StripItem = { id: string; side: boolean; group: number }
type Move = (from: number, to: number) => void

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

// Drag offsets are relative to the initial strip. Do not measure animated
// siblings again as they move out of the way of the pointer.
function beginDrag(strip: HTMLElement, items: readonly StripItem[], from: number, event: PointerEvent) {
  const { pointerId, clientX: startX, clientY: startY } = event
  const viewport = strip.getBoundingClientRect()
  const origin = strip.scrollLeft
  const group = Array.from(strip.querySelectorAll<HTMLElement>('.window-tab'))
    .map((node, index) => ({ node, index, box: node.getBoundingClientRect() }))
    .filter(({ index }) => items[index].group === items[from].group)
    .sort((a, b) => a.box.left - b.box.left)
  const source = group.find((slot) => slot.index === from)!
  const min = group[0].box.left - source.box.left
  const max = group[group.length - 1].box.right - source.box.right
  const shift = source.box.width + parseFloat(getComputedStyle(strip).columnGap)
  // A drag can only expose slots from its own group.
  const leftBound = origin + group[0].box.left - viewport.left - 8
  const rightBound = origin + group[group.length - 1].box.right - viewport.right + 8
  let frame = 0,
    previous = 0,
    x = startX,
    to = from,
    dragging = false

  function place() {
    const dx = clamp(x - startX + strip.scrollLeft - origin, min, max)
    source.node.style.translate = dx + 'px'
    to = from
    for (const { node, index, box } of group) {
      if (index === from) continue
      const middle = box.left + box.width / 2
      const right = middle > source.box.right
      const passed = right ? source.box.right + dx > middle : source.box.left + dx < middle
      node.style.translate = passed ? (right ? -shift : shift) + 'px' : ''
      if (passed && (to === from || right)) to = index
    }
  }

  // Continue revealing tabs even when the pointer is held still at an edge.
  function scroll(now: number) {
    frame = 0
    const edge = 40
    const speed =
      clamp((x - viewport.right + edge) / edge, 0, 1) - clamp((viewport.left + edge - x) / edge, 0, 1)
    if (!speed) return
    const dt = previous ? Math.min(50, now - previous) : 16
    previous = now
    const before = strip.scrollLeft
    const step = Math.max(1, (Math.abs(speed) * 420 * dt) / 1000)
    if (speed < 0 && before > leftBound) strip.scrollLeft = Math.max(before - step, leftBound)
    if (speed > 0 && before < rightBound) strip.scrollLeft = Math.min(before + step, rightBound)
    if (before === strip.scrollLeft) return
    place()
    frame = requestAnimationFrame(scroll)
  }

  return {
    pointerId,
    from,
    update(e: PointerEvent) {
      x = e.clientX
      if (!dragging) {
        if (Math.abs(x - startX) < Math.max(4, Math.abs(e.clientY - startY) / 2)) return
        dragging = true
        strip.dataset.dragging = ''
        source.node.dataset.grabbed = ''
      }
      place()
      if (!frame) {
        previous = 0
        frame = requestAnimationFrame(scroll)
      }
    },
    end(cancel = false) {
      cancelAnimationFrame(frame)
      delete strip.dataset.dragging
      delete source.node.dataset.grabbed
      for (const { node } of group) node.style.removeProperty('translate')
      if (cancel) strip.scrollLeft = origin
      return dragging ? to : undefined
    },
  }
}

export function useWindowTabStrip(items: readonly StripItem[], selected: number, move: Move) {
  const track = useRef<HTMLDivElement>(null)
  const [hiddenCount, setHiddenCount] = useState(0)
  const drag = useRef<ReturnType<typeof beginDrag> | undefined>(undefined)
  const suppressClick = useRef(false)
  const moved = useRef<string | undefined>(undefined)
  const order = JSON.stringify(items.map((item) => item.id))

  function measure(strip: HTMLDivElement) {
    const view = strip.getBoundingClientRect()
    const moreLeft = strip.scrollLeft > 1
    const moreRight = strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1
    let count = 0
    if (moreLeft || moreRight) {
      for (const node of strip.children) {
        const box = node.getBoundingClientRect()
        if (box.left < view.left - 8 || box.right > view.right + 8) count++
      }
    }
    strip.toggleAttribute('data-more-left', moreLeft)
    strip.toggleAttribute('data-more-right', moreRight)
    setHiddenCount(count)
  }

  function cancel() {
    if (drag.current?.end(true) !== undefined) suppressClick.current = true
    drag.current = undefined
  }

  useLayoutEffect(() => {
    const strip = track.current!
    const movedIndex = items.findIndex((item) => item.id === moved.current)
    moved.current = undefined
    const reveal = (index = selected) => {
      if (drag.current) return
      const tab = strip.querySelector(':focus-visible') ?? strip.children[index]
      tab?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      measure(strip)
    }
    const observer = new ResizeObserver(() => reveal())
    observer.observe(strip)
    for (const node of strip.children) observer.observe(node)
    reveal(movedIndex < 0 ? selected : movedIndex)
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !drag.current) return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      cancel()
      observer.disconnect()
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    }
  }, [selected, order])

  const trackProps: HTMLAttributes<HTMLDivElement> = {
    onWheel(e) {
      if (!e.deltaX && !e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY
    },
    onScroll: (e) => measure(e.currentTarget),
    onPointerMove(e) {
      if (drag.current?.pointerId === e.pointerId) drag.current.update(e)
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onPointerUp(e) {
      const current = drag.current
      if (!current || current.pointerId !== e.pointerId) return
      drag.current = undefined
      const to = current.end()
      if (to === undefined) return
      suppressClick.current = true
      if (current.from !== to) {
        moved.current = items[current.from].id
        move(current.from, to)
      }
    },
    onClickCapture(e) {
      if (!suppressClick.current || !e.detail) return
      e.stopPropagation()
      e.preventDefault()
      suppressClick.current = false
    },
  }

  function tabProps(index: number) {
    return {
      'data-session': items[index].side ? '' : undefined,
      'data-group-start': index > 0 && items[index].group !== items[index - 1].group ? '' : undefined,
      onPointerDown(e: PointerEvent<HTMLDivElement>) {
        if (e.button !== 0 || !e.isPrimary || !(e.target instanceof Element)) return
        suppressClick.current = false
        const button = e.target.closest('button')
        if (!button || e.ctrlKey || items.length < 2 || e.target.closest('.window-close')) return
        button.setPointerCapture(e.pointerId)
        drag.current = beginDrag(track.current!, items, index, e)
      },
    }
  }
  return { track, hiddenCount, trackProps, tabProps }
}
