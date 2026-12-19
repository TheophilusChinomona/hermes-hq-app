// A quick window switch shouldn't renegotiate the stream. Resume immediately,
// including when the viewer and its chat are on different displays.
export function viewerVisibility(change: (visible: boolean) => void, page: Document = document) {
  let visible = true
  let presented = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const sync = () => {
    clearTimeout(timer)
    if (!presented) {
      if (visible) change(false)
      visible = false
    } else if (page.hidden) {
      if (visible)
        timer = setTimeout(() => {
          if (!page.hidden || !visible) return
          visible = false
          change(false)
        }, 1500)
    } else if (!visible) {
      visible = true
      change(true)
    }
  }
  page.addEventListener('visibilitychange', sync)
  const detach = typeof window !== 'undefined' ? window.hq?.viewerVisible?.(shown => {
    presented = shown
    sync()
  }) : undefined
  sync()
  return () => {
    clearTimeout(timer)
    detach?.()
    page.removeEventListener('visibilitychange', sync)
  }
}
