import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defaultAttachmentMB, validAttachmentMB } from '../src/shared/attachmentLimit'

// Shared by this installation’s windows. Never import this value from a
// gateway, a profile backup or another client’s appearance preferences.
export class DeviceAttachmentLimit {
  private readonly path: string
  private current = defaultAttachmentMB
  constructor(root: string) {
    this.path = join(root, 'attachment-limit-mb')
    try {
      const saved: unknown = JSON.parse(readFileSync(this.path, 'utf8'))
      if (validAttachmentMB(saved)) this.current = saved
    } catch {
      // First launch or unreadable preference.
    }
  }

  read = () => this.current

  set(value: number) {
    if (!validAttachmentMB(value)) throw Error('Choose an attachment size from 1 to 100 MB.')
    if (value === defaultAttachmentMB) rmSync(this.path, { force: true })
    else {
      const temp = this.path + '.' + randomUUID()
      try {
        writeFileSync(temp, String(value), { flag: 'wx', mode: 0o600 })
        renameSync(temp, this.path)
      } finally {
        rmSync(temp, { force: true })
      }
    }
    this.current = value
  }
}
