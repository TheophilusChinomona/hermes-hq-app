import type { AutoUpdater, Dialog, MenuItem } from 'electron'
import type { HostInfo } from '../src/shared/types'

const itemId = 'beta-updates'
const idleLabel = 'Check for Updates…'

// Squirrel verifies the replacement against the running app's signing requirement.
// Only the signed beta build includes this code. The renderer cannot choose a feed.
export function betaUpdates(
  updater: AutoUpdater,
  dialog: Pick<Dialog, 'showMessageBox'>,
  version: string,
  item: (id: string) => Pick<MenuItem, 'label' | 'enabled'> | null | undefined,
  notify?: (phase: HostInfo['appUpdate']) => void,
) {
  // Focus, pins and active gateways can all replace the native application menu.
  // Keep the state here so a new item starts in the same phase as the old one.
  let state = { label: idleLabel, enabled: true }
  let manual = false
  let ready = ''
  let prompting = false
  let phase: HostInfo['appUpdate']

  function status(label: string, working = false, next?: HostInfo['appUpdate']) {
    state = { label, enabled: !working }
    const menu = item(itemId)
    if (menu) Object.assign(menu, state)
    if (phase !== next) {
      phase = next
      notify?.(phase)
    }
  }

  function failed() {
    status(idleLabel)
    if (manual) {
      void dialog.showMessageBox({
        type: 'warning',
        message: 'Couldn’t update HQ 2 Preview',
        detail:
          'Check your connection and make sure HQ 2 Preview is in Applications. Try again or download the latest beta from gethqapp.com/beta.',
      })
    }
    manual = false
  }

  async function restart() {
    if (prompting) return
    prompting = true
    try {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        message: 'HQ 2 Preview ' + ready + ' is ready',
        detail:
          'Finish any work and quit the separate Workspace app before restarting. If you choose Later, the update installs when you quit HQ 2 Preview.',
        buttons: ['Restart and Install', 'Later'],
        defaultId: 1,
        cancelId: 1,
      })
      if (response === 0) updater.quitAndInstall()
    } finally {
      prompting = false
    }
  }

  updater.on('error', failed)
  updater.on('update-not-available', () => {
    status(idleLabel)
    if (manual) {
      void dialog.showMessageBox({
        type: 'info',
        message: 'You’re up to date',
        detail: 'HQ 2 Preview ' + version + ' is the latest beta.',
      })
    }
    manual = false
  })
  updater.on('update-available', () => status('Downloading Update…', true, 'downloading'))
  updater.on('update-downloaded', (_event, _notes, name) => {
    ready = name || 'update'
    manual = false
    status('Restart to Update…', false, 'ready')
    void restart()
  })

  let configured = false
  function check(interactive = true) {
    if (!state.enabled) return
    if (ready) {
      if (interactive) void restart()
      return
    }
    manual = interactive
    status('Checking for Updates…', true)
    try {
      if (!configured) {
        updater.setFeedURL({ url: 'https://gethqapp.com/beta/mac/arm64/' + version })
        configured = true
      }
      updater.checkForUpdates()
    } catch {
      failed()
    }
  }

  return {
    check,
    get phase() { return phase },
    review: () => phase === 'ready' ? restart() : undefined,
    menuItem: () => ({ id: itemId, ...state, click: () => check() }),
  }
}
