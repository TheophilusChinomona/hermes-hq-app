import type { Menu, MenuItemConstructorOptions, Tray } from 'electron'
import { existsSync, writeFileSync } from 'node:fs'

type Close = { packaged: boolean; quitting: boolean; windows: number; tray: boolean }

// Closing a window ends its alerts, so the last one hides instead. Without an icon near the clock there would be no
// way back to a hidden window, so it closes as usual.
export const hidesOnClose = ({ packaged, quitting, windows, tray }: Close) =>
  packaged && !quitting && windows === 1 && tray

type Options = {
  name: string
  noteFile: string
  text: (key: string) => string
  open: () => void
  quit: () => void
  tray: () => Pick<Tray, 'on' | 'setToolTip' | 'setContextMenu' | 'displayBalloon' | 'isDestroyed' | 'destroy'>
  menu: (items: MenuItemConstructorOptions[]) => Menu
}

export class NotificationAreaIcon {
  private icon?: ReturnType<Options['tray']>
  constructor(private options: Options) {}
  get shown() {
    return !!this.icon && !this.icon.isDestroyed()
  }
  start() {
    const { name, open, quit, text, tray, menu } = this.options
    const icon = tray()
    icon.on('click', open)
    icon.on('balloon-click', open)
    icon.setContextMenu(menu([
      { label: text('Open') + ' ' + name, click: open },
      { type: 'separator' },
      { label: text('Quit'), click: quit },
    ]))
    this.icon = icon
    this.unread(0)
  }
  unread(count: number) {
    if (this.shown) this.icon!.setToolTip(count > 0 ? `${this.options.name} · ${count} unread` : this.options.name)
  }
  // Say where the app went the first time only.
  hidden() {
    const { name, noteFile, text } = this.options
    if (!this.shown || existsSync(noteFile)) return
    try {
      writeFileSync(noteFile, '1', { mode: 0o600 })
    } catch {
      return
    }
    this.icon!.displayBalloon({
      title: text(name + ' is still running'),
      content: text('Alerts will keep arriving. To stop, right-click this icon and choose Quit.'),
      iconType: 'info',
    })
  }
  close() {
    if (this.shown) this.icon!.destroy()
    this.icon = undefined
  }
}
