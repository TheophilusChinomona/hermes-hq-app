import { say } from '../dialogText'
import { accessHeaders } from '../remoteAuth'
import type { AccessToken } from '../../src/shared/gateways'
import { clipboard, dialog, nativeImage, shell, type BrowserWindow } from 'electron'
import { basename } from 'node:path'
import { open, stat, readFile, writeFile } from 'node:fs/promises'
import { ClawWindows } from './windows'
import { validExternalUrl } from './isolation'
import { browserLink } from './browserImages'
import { openClawDeviceId, type OpenClawCredentials } from '../openClawTransport'
import { approveDevice, clawApprovalScope } from '../deviceApproval'
import { waitForFocus } from '../focusWait'
import type { HostOps } from './page'

// Device grants stay out of the app's renderer, logs and navigation history.
// Only an explicit Copy in this sheet puts a short-lived setup value on the clipboard.
export function clawHost(
  owner: () => BrowserWindow | null,
  account: () => { base: string; device: OpenClawCredentials; access?: AccessToken },
): HostOps & { serve: (url: string) => Response | undefined } {
  const windows = new ClawWindows(account)
  const usable = (win: BrowserWindow | null): win is BrowserWindow =>
    !!win && !win.isDestroyed() && win.isVisible() && win.isFocused()
  const current = () => {
    const win = owner()
    if (!usable(win)) throw Error('Return to this gateway window to continue.')
    return win
  }
  const approveOnLinux = async (scope?: 'reveal' | 'pairing') => {
    const win = owner()
    await approveDevice(clawApprovalScope(scope))
    if (!win || win.isDestroyed()) throw Error('Return to this gateway window to continue.')
    if (!(await waitForFocus(() => usable(win) && owner() === win)))
      throw Error('Return to this gateway window to continue.')
  }
  return {
    deviceId: () => openClawDeviceId(account().device),
    gateway: () => account().base,
    fingerprint: () => account().device.tlsFingerprint,
    headers: () => accessHeaders(account().access),
    async terminalFiles() {
      const win = current()
      const result = await dialog.showOpenDialog(win, {
        title: say('Upload to the OpenClaw terminal'),
        buttonLabel: say('Upload'),
        message: say('Choose files to send to this gateway. Up to 16 MB per file.'),
        properties: ['openFile', 'multiSelections'],
      })
      if (result.canceled) return []
      if (current() !== win || result.filePaths.length > 16) throw Error('Choose up to 16 files.')
      const files: { name: string; data: Buffer }[] = []
      let total = 0
      for (const path of result.filePaths) {
        const file = await open(path, 'r')
        try {
          const { size } = await file.stat()
          if (!size || size > 16 * 1024 * 1024 || (total += size) > 64 * 1024 * 1024)
            throw Error('Choose files up to 16 MB each and 64 MB in total.')
          const data = Buffer.alloc(size)
          let n = 0
          while (n < size) {
            const part = await file.read(data, n, size - n, n)
            if (!part.bytesRead) throw Error('A selected file changed. Select it again.')
            n += part.bytesRead
          }
          files.push({ name: basename(path), data })
        } finally {
          await file.close()
        }
      }
      return files
    },
    view: async (url, title, portal) => {
      await windows.open(url, title, undefined, false, portal)
    },
    html: async (source, title) => {
      await windows.open('', title, source)
    },
    widget: (view) => windows.widget(view),
    frame: (view, id) => windows.frame(view, id),
    unframe: (id) => windows.unframe(id),
    serve: (url) => windows.serve(url),
    async confirmWidget(widget, title, detail) {
      const win = current()
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        message: title,
        detail: widget + '\n\n' + detail,
        buttons: [say('Cancel'), say('Continue')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (result.response !== 1 || current() !== win) throw Error('Declined.')
    },
    download: (url, signal) => windows.download(url, signal),
    media: (path, signal) => windows.media(path, signal),
    async save(filename, data, valid) {
      const win = current()
      const chosen = await dialog.showSaveDialog(win, {
        defaultPath: filename,
        properties: ['showOverwriteConfirmation', 'createDirectory'],
      })
      if (chosen.canceled || !chosen.filePath) return false
      if (!valid() || current() !== win) throw Error('Refresh before saving this file.')
      await writeFile(chosen.filePath, data, { mode: 0o600 })
      return true
    },
    async picture(title, data) {
      current()
      const image = nativeImage.createFromBuffer(data)
      if (image.isEmpty()) throw Error('The gateway returned an unreadable picture.')
      const { width, height } = image.getSize()
      const fit =
        Math.max(width, height) <= 2000
          ? image
          : image.resize(width > height ? { width: 2000 } : { height: 2000 })
      const source = 'data:image/jpeg;base64,' + fit.toJPEG(84).toString('base64')
      await windows.open(
        '',
        title,
        '<!doctype html><html lang="en"><meta charset="utf-8"><style>body{margin:0;background:#111}img{display:block;width:100vw;height:100vh;object-fit:contain}img:focus{width:auto;height:auto}</style><img tabindex="0" alt="Preview" src="' +
          source +
          '"></html>',
      )
    },
    qr: (title, source) => windows.qr(title, source),
    nostr: (accountId, fields, signal) => windows.nostr(accountId, fields, signal),
    clear: () => windows.clear(),
    copy: async (value) => {
      current()
      await clipboard.writeText(value)
    },
    open: (url) => shell.openExternal(validExternalUrl(url)),
    browse: async (url) => {
      current()
      const link = browserLink(url)
      if (!link) throw Error('This address cannot be opened.')
      await shell.openExternal(link)
    },
    async confirmExternal(url, host) {
      const win = current()
      const checked = new URL(validExternalUrl(url))
      const result = await dialog.showMessageBox(win, {
        type: 'question',
        message: say('Open %@ in your browser?', host || checked.host),
        detail:
          say('This OpenClaw gateway advertised a Control UI on a different address:') +
          '\n\n' +
          checked.origin +
          checked.pathname,
        buttons: [say('Cancel'), say('Open')],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      return result.response === 1 && current() === win
    },
    approve: (scope) => {
      if (process.platform !== 'linux') return approveDevice('gatewayEdit')
      return approveOnLinux(scope)
    },
    async reveal(title, detail, qr, command) {
      const win = current()
      const controller = new AbortController()
      const hide = () => controller.abort()
      const timer = setTimeout(hide, 60000)
      win.once('closed', hide)
      win.once('blur', hide)
      try {
        const icon =
          qr && qr.length <= 1000000 && /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(qr)
            ? nativeImage.createFromDataURL(qr)
            : undefined
        const choice = await dialog.showMessageBox(win, {
          type: 'none',
          message: title,
          detail,
          icon,
          buttons: [
            say('Hide'),
            say('Copy for one minute'),
            ...(command ? [say('Copy node CLI command')] : []),
          ],
          cancelId: 0,
          defaultId: 0,
          noLink: true,
          signal: controller.signal,
        })
        const chosen = choice.response === 1 ? detail : choice.response === 2 ? command : undefined
        if (chosen && !controller.signal.aborted && current() === win) {
          await clipboard.writeText(chosen)
          setTimeout(() => {
            void clipboard
              .readText()
              .then((text) => (text === chosen ? clipboard.clear() : undefined))
              .catch(() => {})
          }, 60000).unref()
        }
      } finally {
        clearTimeout(timer)
        win.off('closed', hide)
        win.off('blur', hide)
      }
    },
    async avatar() {
      const win = current()
      const choice = await dialog.showOpenDialog(win, {
        title: say('Choose an OpenClaw profile photo'),
        buttonLabel: say('Use photo'),
        properties: ['openFile'],
        filters: [{ name: 'Image', extensions: ['jpg', 'jpeg', 'png'] }],
      })
      if (choice.canceled || !choice.filePaths[0]) return
      const file = choice.filePaths[0]
      const info = await stat(file)
      if (!info.isFile() || info.size > 20 * 1024 * 1024) throw Error('Choose an image under 20 MB.')
      const photo = nativeImage.createFromBuffer(await readFile(file))
      if (photo.isEmpty()) throw Error('Choose a JPEG or PNG image.')
      const { width, height } = photo.getSize()
      const resized =
        Math.max(width, height) > 512
          ? photo.resize(width > height ? { width: 512 } : { height: 512 })
          : photo
      const b64 = resized.toJPEG(78).toString('base64')
      if (!b64 || b64.length > 700000) throw Error('Choose a smaller image.')
      const confirm = await dialog.showMessageBox(win, {
        type: 'question',
        icon: resized,
        message: say('Use this photo on OpenClaw?'),
        detail: say('This photo will be visible to people on this gateway.'),
        buttons: [say('Cancel'), say('Upload photo')],
        defaultId: 0,
        cancelId: 0,
      })
      if (confirm.response === 1 && current() === win) return b64
    },
  }
}
