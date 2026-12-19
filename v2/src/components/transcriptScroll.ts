// Keep only coordinates for recently visited panes, local to this window.
type Point = { id: string; offset: number }
type Anchor = Point & { next?: Point; block?: { index: number; offset: number } }
const positions = new Map<string, Anchor>()
export function hasReadingPosition(gateway: string | undefined, account: string | undefined, key: string, sid: string) {
  return positions.has(JSON.stringify([gateway, account, key, sid, false])) ||
    positions.has(JSON.stringify([gateway, account, key, sid, true]))
}

export function transcriptScroll(scope: string, showJump: (visible: boolean) => void) {
  let anchor = positions.get(scope)
  let follow = !anchor
  let lastTop: number | undefined
  let destination: number | undefined
  let atBottom = false

  function remember(pane: HTMLElement) {
    lastTop = pane.scrollTop
    const gap = pane.scrollHeight - pane.clientHeight - lastTop
    atBottom = gap <= 1
    showJump(destination === undefined && gap > 120)
  }

  function pause(pane: HTMLElement) {
    if (destination !== undefined) pane.scrollTo({ top: pane.scrollTop, behavior: 'instant' })
    destination = undefined
    follow = false
    anchor = undefined
    remember(pane)
  }

  return {
    initialRow: anchor?.id,
    save() {
      if (lastTop === undefined) return
      positions.delete(scope)
      if (!anchor || follow || atBottom) return
      if (positions.size >= 100) positions.delete(positions.keys().next().value!)
      positions.set(scope, anchor)
    },
    pause,
    interrupt(pane: HTMLElement) {
      if (destination !== undefined) pause(pane)
    },
    bottom(pane: HTMLElement) {
      const end = pane.scrollHeight - pane.clientHeight
      const smooth = end - pane.scrollTop > 1 && !matchMedia('(prefers-reduced-motion: reduce)').matches
      destination = smooth ? end : undefined
      follow = true
      anchor = undefined
      pane.scrollTo({ top: end, behavior: smooth ? 'smooth' : 'instant' })
      remember(pane)
    },
    center(pane: HTMLElement, target: Range | HTMLElement) {
      pause(pane)
      const box = target.getBoundingClientRect()
      const viewport = pane.getBoundingClientRect()
      pane.scrollTop += box.top - viewport.top + (box.height - viewport.height) / 2
      // Another layout (or a chat switch) can precede the scroll event.
      const element = 'startContainer' in target ? target.startContainer.parentElement : target
      const row = element?.closest<HTMLElement>('[data-history]')
      if (row) anchor = { id: row.dataset.history!, offset: row.getBoundingClientRect().top - viewport.top }
      remember(pane)
      return box
    },
    // Use the same measured content coordinates for both restoration and
    // windowing. A user scroll during a slow prepend supersedes the old offset.
    sync(
      pane: HTMLElement,
      rows: { id: string }[],
      tops: number[],
      inset: number,
      event: 'layout' | 'scroll' | 'end',
      blocks?: (index: number) => NodeListOf<HTMLElement> | undefined,
    ) {
      const end = pane.scrollHeight - pane.clientHeight
      if (destination !== undefined) {
        if (event !== 'end') return false
        follow = pane.scrollTop >= Math.min(destination, end) - 1
        destination = undefined
      }
      const moved = lastTop !== undefined && Math.abs(pane.scrollTop - lastTop) >= 0.5
      const clamped = lastTop !== undefined && lastTop > end && pane.scrollTop >= end - 1
      const delta = moved && !clamped && event !== 'end' ? pane.scrollTop - lastTop! : 0
      if (delta) {
        follow = end - pane.scrollTop <= 1
      }
      if (event === 'layout' && !follow && anchor) {
        const { id, offset, next, block } = anchor
        let index = rows.findIndex((row) => row.id === id)
        let desired = tops[index] - offset
        if (index < 0 && next) {
          // Prepending can regroup the leading steps into a different row.
          index = rows.findIndex((row) => row.id === next.id)
          desired = tops[index] - next.offset
        } else if (index >= 0 && block) {
          const el = blocks?.(index)?.[block.index]
          if (el) desired = pane.scrollTop + el.getBoundingClientRect().top - pane.getBoundingClientRect().top - block.offset
        }
        if (index >= 0) {
          desired += delta
          if (Math.abs(pane.scrollTop - desired) >= 0.5) pane.scrollTop = desired
        } else if (lastTop === undefined) follow = true
      }
      if (follow && end - pane.scrollTop > 1) pane.scrollTop = end
      remember(pane)
      if (!follow) {
        const index = Math.max(
          0,
          tops.findLastIndex((top) => top <= pane.scrollTop + inset),
        )
        anchor = { id: rows[index].id, offset: tops[index] - pane.scrollTop }
        if (rows[index + 1]) anchor.next = { id: rows[index + 1].id, offset: tops[index + 1] - pane.scrollTop }
        // A delivered picture can grow inside the row. Preserve the first
        // block still being read without retaining any DOM across visits.
        const parts = blocks?.(index)
        if (parts?.length) {
          const top = pane.getBoundingClientRect().top
          for (let i = 0; i < parts.length; i++) {
            const rect = parts[i].getBoundingClientRect()
            if (rect.bottom <= top + inset) continue
            anchor.block = { index: i, offset: rect.top - top }
            break
          }
        }
      } else anchor = undefined
      return event === 'scroll' && moved && !clamped && !follow
    },
  }
}
