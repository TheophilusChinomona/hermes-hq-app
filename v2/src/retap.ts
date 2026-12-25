import { placeOnShow } from './rail'
import { get, guardWorkspace, requestCloseBotInfo } from './store'

/** The page's own list: the shallowest scrolling area at least half as tall as the page. */
export function mainScroll(root: HTMLElement) {
  const least = root.clientHeight / 2
  let level: Element[] = [root]
  while (level.length) {
    const next: Element[] = []
    for (const el of level) {
      if (!(el instanceof HTMLElement) || el instanceof HTMLTextAreaElement || !el.clientHeight) continue
      if (
        el.clientHeight >= least &&
        el.scrollHeight > el.clientHeight + 1 &&
        /auto|scroll/.test(getComputedStyle(el).overflowY)
      )
        return el
      next.push(...el.children)
    }
    level = next
  }
}

/** Whether this place is already the one on screen. */
export function onShow(id: string, s = get()) {
  const page = placeOnShow(s)
  // The list beside a chat. A narrow or read-only window opens the full page instead.
  if (
    page === 'sessions' &&
    !s.workspace &&
    (s.sessionPanel !== 'open' || window.innerWidth < 760 || s.host?.readOnly)
  )
    return false
  if (s.modal || s.gatewayOpen) return false
  if (id === 'bots' || id === 'home') return !page && !s.sessionOrigin && !s.browserOpen
  const changes = page === 'files' && s.filesView?.page === 'changes'
  if (id === 'review') return changes
  if (id === 'artifacts' || id === 'files') return page === 'files' && !changes
  return page === id
}

/** A second choice of the place on show: an open item closes back to its list, and a list goes back to its top. */
export function retap() {
  const s = get()
  if (s.workspace && !window.dispatchEvent(new Event('hq-back', { cancelable: true }))) return
  if (!s.workspace && s.manage) return requestCloseBotInfo()
  const root = document.querySelector<HTMLElement>(
    s.workspace ? '.work-page' : s.sessionPanel ? '#session-list' : '#bot-list',
  )
  if (!root) return
  const back = [...root.querySelectorAll<HTMLButtonElement>('[data-page-back]')].find(
    (el) => el.offsetParent && !el.disabled,
  )
  // Leaving an unsaved edit asks first, as leaving the page does.
  if (back) return guardWorkspace(() => back.click())
  mainScroll(root)?.scrollTo({
    top: 0,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  })
}
