import { macOrWindows } from './shared/computer'
import { useLayoutEffect, useRef, useState } from 'react'
import { AppWindow } from 'lucide-react'
import { captureHostVersion, get, mergeHostRead, modal, navigate, set, toast, useHQ, receive, type State } from './store'
import { followPresence } from './botPresence'
import { keyFor } from './shared/identity'
import { emptyThread } from './shared/messages'
import type { WindowView } from './shared/utilityWindows'
import { Button } from './components/ui'
import { warm } from './lazy'

export function useDetachAction({
  profile,
  view,
  disabled,
}: {
  profile: string
  view: WindowView
  disabled?: boolean
}) {
  const desktop = useHQ((s) => macOrWindows(s.host?.platform))
  const [busy, wait] = useState(false)
  const locked = useRef(disabled)
  useLayoutEffect(() => {
    locked.current = disabled
  }, [disabled])
  if (!desktop || window.hq?.utility) return null
  async function open() {
    const { bots, modal: dialog, workspace, viewer, target } = get()
    wait(true)
    try {
      await window.hq.windowAction({ action: 'open', view: { ...view, profile, bots } })
      const state = get()
      if (
        locked.current ||
        state.modal !== dialog ||
        state.target !== target ||
        state.workspace !== workspace ||
        state.viewer !== viewer ||
        state.workEdit
      )
        return
      if (view.kind === 'tasks') navigate('chat')
      else modal()
    } catch (error) {
      toast(error)
    } finally {
      wait(false)
    }
  }
  const name = {
    settings: 'Settings',
    file: 'file',
    tasks: 'Tasks',
    screen: 'screen',
    watchBrowser: 'browser',
  }[view.kind]
  return {
    label: 'Open ' + name + ' in a separate window',
    icon: AppWindow,
    disabled: disabled || busy,
    action: open,
  }
}

export function DetachButton(props: Parameters<typeof useDetachAction>[0]) {
  const item = useDetachAction(props)
  if (!item) return null
  const { action, ...button } = item
  return <Button {...button} plain size={16} onClick={action} />
}

// One owner writes preferences and owns chat subscriptions and reminders.
// Utility windows follow the owner's persisted settings in the same partition.
export function startUtility() {
  let disposed = false
  const kind = window.hq?.utility
  if (kind === 'settings') warm('agentHub')
  else if (kind === 'tasks') warm('workPage', 'tasks')
  else if (kind === 'file') warm('fileViewer')
  else if (kind === 'screen') warm('screen')
  else if (kind === 'watchBrowser') warm('watchBrowser')
  const close = () => void window.hq.windowAction({ action: 'close' }).catch(toast)
  const stop = window.hq.listen((event) => {
    if (['utilityAccess', 'gatewayRenamed', 'gatewaySwitching', 'attachmentLimit', 'hardware'].includes(event.kind))
      receive(event)
    // A task in this window can say that its Bot needs you in its browser.
    if (event.kind === 'browserActivity') followPresence(event, get())
  })
  function update(e: StorageEvent) {
    if (e.key === 'hq.settings' && e.newValue) {
      try {
        set({ prefs: JSON.parse(e.newValue) })
      } catch {
        /* Ignore malformed preferences. */
      }
    }
  }
  window.addEventListener('storage', update)
  const keydown = (event: KeyboardEvent) => {
    if (
      event.key === 'Escape' &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !document.querySelector('dialog[open],[role="menu"],:popover-open')
    ) {
      if (!window.dispatchEvent(new Event('hq-back', { cancelable: true }))) return
      close()
    }
  }
  window.addEventListener('keydown', keydown)
  let unsubscribe: (() => void) | undefined
  const hostStarted = captureHostVersion()
  void Promise.all([window.hq.windowAction({ action: 'ready' }), window.hq.call('host', undefined)])
    .then(([view, host]) => {
      if (disposed || !view) return
      const mergedHost = mergeHostRead(host, hostStarted)
      document.documentElement.dataset.utility = view.kind
      const key = keyFor(view.profile, 'chatOnly' in view && view.chatOnly ? view.sid || 'draft' : undefined)
      const opening: Partial<State> =
        view.kind === 'tasks'
          ? { workspace: { page: 'tasks', profile: view.profile, task: view.task, taskView: view.taskView } }
          : view.kind === 'settings'
            ? { agentRoute: view.route, modal: 'agent', target: view.profile }
            : view.kind === 'file'
              ? { modal: 'file', viewer: view.viewer, preview: view.preview, fileSource: view.fileSource }
              : { modal: view.kind, target: view.profile }
      const thread = {
        ...emptyThread(view.profile),
        sid: 'sid' in view ? view.sid : undefined,
        readonly: 'Open the original conversation to edit its draft.',
      }
      set({
        ...opening,
        status: 'online',
        host: mergedHost,
        bots: view.bots,
        active: view.profile,
        key,
        threads: { [key]: thread },
      })
      unsubscribe = useHQ.subscribe((state, old) => {
        if (state.workEdit !== old.workEdit)
          void window.hq.windowAction({ action: 'protect', dirty: !!state.workEdit }).catch(toast)
        if (!state.workspace && !state.modal && !state.gatewayOpen)
          requestAnimationFrame(() => {
            if (!disposed && !get().workspace && !get().modal && !get().gatewayOpen) close()
          })
      })
    })
    .catch((error) => toast(error))
  return () => {
    disposed = true
    stop()
    unsubscribe?.()
    window.removeEventListener('storage', update)
    window.removeEventListener('keydown', keydown)
  }
}
export function useUtilityEdits(dirty: boolean) {
  useLayoutEffect(() => {
    if (!window.hq?.utility) return
    const protect = (dirty: boolean) =>
      void window.hq.windowAction({ action: 'protect', dirty }).catch(() => {})
    protect(dirty)
    return () => protect(false)
  }, [dirty])
}
