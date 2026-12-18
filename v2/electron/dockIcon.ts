import { app, nativeImage, nativeTheme } from 'electron'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  dockChoice,
  dockIcons,
  dockLook,
  type DockChoice,
  type DockOps,
  type DockStatus,
} from '../src/shared/dockIcon'

// One preference for the whole Dock, independent of Bot and gateway. No
// bundle modification or sync. Finder keeps using the signed app icon.
export class DockIcon {
  private selected: DockChoice = { icon: 'AppIcon', look: 'automatic' }
  private readonly preference: string
  private previews = new Map<string, DockStatus['previews']>()
  private customized = false
  constructor(root: string) {
    this.preference = join(root, 'dock-icon.json')
  }
  start() {
    if (existsSync(this.preference)) {
      try {
        const selected = dockChoice(JSON.parse(readFileSync(this.preference, 'utf8')))
        this.install(selected)
        this.selected = selected
        this.customized = true
      } catch {
        /* Leave the bundle icon intact on an unreadable installation. */
      }
    }
    nativeTheme.on('updated', () => {
      if (this.customized && this.selected.look === 'automatic') {
        try {
          this.install(this.selected)
        } catch {
          /* Keep the last good icon. */
        }
      }
    })
  }
  private install(choice: DockChoice) {
    const look = dockLook(choice, nativeTheme.shouldUseDarkColors)
    const icon = nativeImage.createFromBuffer(
      readFileSync(join(__dirname, 'dock', choice.icon + '-' + look + '.png')),
    )
    if (icon.isEmpty() || !app.dock) throw Error('This installation does not include the selected Dock icon.')
    app.dock.setIcon(icon)
  }
  private pictures(choice: DockChoice) {
    const look = dockLook(choice, nativeTheme.shouldUseDarkColors)
    let result = this.previews.get(look)
    if (!result) {
      result = Object.fromEntries(
        Object.keys(dockIcons).map((id) => [
          id,
          'data:image/png;base64,' +
            readFileSync(join(__dirname, 'dock', id + '-' + look + '-small.png')).toString('base64'),
        ]),
      ) as DockStatus['previews']
      this.previews.set(look, result)
    }
    return result
  }
  run(input: DockOps['dockIcon'][0]): DockStatus {
    if (input.action === 'set') {
      const next = dockChoice(input)
      const previews = this.pictures(next)
      const staged = this.preference + '.new'
      writeFileSync(staged, JSON.stringify(next), { mode: 0o600 })
      this.install(next)
      try {
        renameSync(staged, this.preference)
      } catch {
        this.install(this.selected)
        throw Error('Could not save this Dock icon on your Mac.')
      }
      this.selected = next
      this.customized = true
      return { ...next, previews }
    }
    return { ...this.selected, previews: this.pictures(this.selected) }
  }
}
