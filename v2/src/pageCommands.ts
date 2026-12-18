import type { State } from './store'

type PageCommand = 'find' | 'refresh' | 'next' | 'previous'

// An unsupported shortcut on a sheet still belongs to that sheet. Never route
// it to an editor (or a different chat) underneath.
function pageControl(root: Element, action: PageCommand) {
  if (action === 'next' || action === 'previous') return
  const selector =
    action === 'find' ? 'input[data-page-find],input[type="search"]' : 'button[data-page-refresh]'
  const controls = Array.from(root.querySelectorAll<HTMLInputElement | HTMLButtonElement>(selector)).filter(
    (el) => !el.closest('[inert],[aria-hidden="true"]') && el.checkVisibility({ visibilityProperty: true }),
  )
  const item = controls.find((el) => el === document.activeElement) ?? controls[0]
  // Pages with Refresh inside an overflow menu have no mounted refresh button.
  if (!item && action === 'refresh') root.dispatchEvent(new Event('hq:page-refresh'))
  if (!item || item.disabled) return
  if (item instanceof HTMLInputElement) {
    item.focus()
    item.select()
  } else item.click()
}

// Return false only for the unobstructed conversation.
export function pageCommand(action: PageCommand, state: State) {
  if (state.discardWork || state.recordingShortcut || document.querySelector('[role="menu"]')) return true
  const sheet =
    document.querySelector(':popover-open') ?? Array.from(document.querySelectorAll('dialog[open]')).at(-1)
  if (sheet || state.modal || state.gatewayOpen || state.localGuide) {
    if (sheet) pageControl(sheet, action)
    return true
  }
  const sessions = document.activeElement?.closest('#session-list')
  if (sessions && !state.workspace) {
    pageControl(sessions, action)
    return true
  }
  if (state.workspace || state.manage || state.sidebarOpen) {
    const root = document.querySelector(
      state.workspace ? '.work-page' : state.manage ? 'main.manage' : '.sidebar',
    )
    if (root && !(action === 'refresh' && state.workEdit)) pageControl(root, action)
    return true
  }
  const inspector = document.querySelector('.inspector:not(.browser-pane)')
  if (inspector && (state.floatInfo || inspector.contains(document.activeElement))) {
    pageControl(inspector, action)
    return true
  }
  if (state.browserOpen) {
    window.dispatchEvent(new CustomEvent('hq.browser.command', { detail: action }))
    return true
  }
  return false
}
