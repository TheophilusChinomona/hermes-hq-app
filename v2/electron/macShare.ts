import { randomUUID } from 'node:crypto'
import { constants, rmSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readdir, rm, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Files } from './files'
import type { SharedItems, SharedFile, ShareInput, ShareOps } from '../src/shared/macShare'
import { record, safeName } from '../src/shared/identity'
import { defaultAttachmentMB, megabyte } from '../src/shared/attachmentLimit'

const headerLimit = 2 * 1024 * 1024
const fileLimit = defaultAttachmentMB * megabyte
const expired = 'These items are no longer available. Share them again.'
const invalid = 'Could not read the shared items. Share text, links or up to 10 files.'
const reviewLifetime = 15 * 60 * 1000
export class DuplicateShare extends Error {
  constructor(readonly pending: boolean) {
    super('These items are already being shared.')
  }
}
export function shareTicket(path: string) {
  return /^HQBot-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.hqshare$/i.exec(basename(path))?.[1]
}
type Item = SharedItems & {
  source: string
  folder: string
  gateway: string
  timer?: ReturnType<typeof setTimeout>
  busy?: boolean
}
type Host = {
  root: string
  files: Pick<Files, 'checkSize' | 'pick'>
  writable: () => boolean
  move: (gateway: string) => void
}

function decode(header: Buffer, size: number) {
  const row = record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(header)))
  if (
    row.format !== 'HQBotShare1' ||
    typeof row.message !== 'string' ||
    row.message.includes('\0') ||
    row.message.length > 262144 ||
    !Array.isArray(row.files) ||
    row.files.length > 10 ||
    (!row.files.length && !row.message.trim())
  )
    throw Error(invalid)
  const files: SharedFile[] = row.files.map((item) => {
    const { name, bytes } = record(item)
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 255 ||
      /[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name) ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes <= 0 ||
      bytes > fileLimit
    )
      throw Error(invalid)
    const safe = safeName(name).trim().replace(/^\.+/, '')
    if (!safe || Buffer.byteLength(safe) > 240) throw Error(invalid)
    return { key: randomUUID(), name: safe, bytes }
  })
  if (files.reduce((n, f) => n + f.bytes, 0) !== size) throw Error(invalid)
  return { message: row.message, files }
}
async function read(source: FileHandle, bytes: number, start: number) {
  const data = Buffer.alloc(bytes)
  let offset = 0
  while (offset < bytes) {
    const { bytesRead } = await source.read(data, offset, bytes - offset, start + offset)
    if (!bytesRead) throw Error(invalid)
    offset += bytesRead
  }
  return data
}
// A file opened from Finder is untrusted. No file paths, destinations,
// callback URLs or commands from it are ever interpreted. Only the declared
// sequence of bytes is copied into our own private staging area.
async function unpack(path: string, folder: string) {
  const source = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await source.stat()
    if (!info.isFile() || info.size < 5 || info.size > headerLimit + 4 + 10 * fileLimit) throw Error(invalid)
    const length = (await read(source, 4, 0)).readUInt32BE()
    if (length > headerLimit || length + 4 > info.size) throw Error(invalid)
    const items = decode(await read(source, length, 4), info.size - length - 4)
    let at = length + 4
    for (const item of items.files) {
      const file = await open(join(folder, item.key), 'wx', 0o600)
      try {
        for (let remaining = item.bytes; remaining > 0;) {
          const chunk = await read(source, Math.min(remaining, megabyte), at)
          await file.writeFile(chunk)
          remaining -= chunk.length
          at += chunk.length
        }
      } finally {
        await file.close()
      }
    }
    const end = await source.stat()
    if (end.size !== info.size || end.ctimeMs !== info.ctimeMs || end.mtimeMs !== info.mtimeMs)
      throw Error(invalid)
    return items
  } finally {
    await source.close()
  }
}
function selection(row: Item, keys: string[]) {
  if (
    !Array.isArray(keys) ||
    keys.length > 10 ||
    new Set(keys).size !== keys.length ||
    keys.some((key) => !row.files.some((f) => f.key === key))
  )
    throw Error(expired)
  return row.files.filter((f) => keys.includes(f.key))
}

export class MacShares {
  private queue: Item[] = []
  private pending = new Map<string, { gateway: string; cancelled: boolean }>()
  // Launch Services may deliver open-file more than once. Retain only ticket IDs
  // for the review interval, including after the review is moved or dismissed.
  private received = new Map<string, number>()
  private ready?: Promise<void>
  private folder: string
  private closed = false
  constructor(
    root: string,
    private changed: (gateway: string) => void,
  ) {
    this.folder = join(root, 'Incoming Shares')
  }
  // Only used by the single app instance. Remove our interrupted imports,
  // never the external file handed to the app by Launch Services.
  initialize() {
    return (this.ready ??= (async () => {
      await mkdir(this.folder, { recursive: true, mode: 0o700 })
      for (const name of await readdir(this.folder)) {
        if (/^item-[0-9A-Za-z]{6}$/.test(name))
          await rm(join(this.folder, name), { force: true, recursive: true })
      }
    })())
  }
  // Unlike a document from the Finder, only the authenticated in-process
  // shortcut bridge supplies this path. Still apply the same content checks.
  async forShortcut(path: string, message: string, host: Pick<Host, 'files' | 'root' | 'writable'>) {
    if (
      !shareTicket(path) ||
      !/^HQBot-Share-[0-9a-f-]{36}$/i.test(basename(dirname(path))) ||
      !host.writable() ||
      this.closed
    )
      throw Error(invalid)
    await this.initialize()
    const folder = await mkdtemp(join(this.folder, 'item-'))
    try {
      const payload = await unpack(path, folder)
      if (payload.message !== message || !payload.files.length) throw Error(invalid)
      return await adoptShare(folder, payload.files, host)
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => {})
    }
  }
  async receive(path: string, gateway: string) {
    const key = shareTicket(path)?.toLowerCase()
    if (!key || this.closed) throw Error(invalid)
    if (this.pending.has(key)) throw new DuplicateShare(true)
    for (const [id, until] of this.received) if (until <= Date.now()) this.received.delete(id)
    if (this.received.has(key) || this.queue.some((item) => item.source === key)) throw new DuplicateShare(false)
    if (this.queue.length + this.pending.size >= 5)
      throw Error('Review your pending shares before sharing more.')
    const request = { gateway, cancelled: false }
    this.pending.set(key, request)
    let dir: string | undefined
    try {
      await this.initialize()
      if (this.closed || request.cancelled) throw Error(expired)
      dir = await mkdtemp(join(this.folder, 'item-'))
      const items = await unpack(path, dir)
      if (this.closed || request.cancelled) throw Error(expired)
      const row: Item = { gateway, source: key, ticket: randomUUID(), folder: dir, ...items }
      this.queue.push(row)
      this.received.set(key, Date.now() + reviewLifetime)
      if (this.received.size > 512) this.received.delete(this.received.keys().next().value!)
      dir = undefined
      this.expire(row)
      this.changed(gateway)
      return row.ticket
    } catch {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw Error(invalid)
    } finally {
      this.pending.delete(key)
    }
  }
  private expire(item: Item) {
    clearTimeout(item.timer)
    item.timer = setTimeout(
      () => {
        if (item.busy) this.expire(item)
        else this.remove(item)
      },
      reviewLifetime,
    )
    item.timer.unref()
  }
  private remove(item: Item) {
    clearTimeout(item.timer)
    this.queue = this.queue.filter((entry) => entry !== item)
    void rm(item.folder, { recursive: true, force: true }).catch(() => {})
    this.changed(item.gateway)
  }
  forget(gateway: string) {
    for (const request of this.pending.values()) if (request.gateway === gateway) request.cancelled = true
    for (const item of this.queue) if (item.gateway === gateway) this.remove(item)
  }
  close() {
    this.closed = true
    for (const item of this.queue) {
      clearTimeout(item.timer)
      try {
        rmSync(item.folder, { recursive: true, force: true })
      } catch {
        /* Clean up at next launch. */
      }
    }
    this.queue = []
  }
  async run(gateway: string, input: ShareInput, host: Host): Promise<ShareOps['macShare'][1]> {
    const row = this.queue.find((item) => item.gateway === gateway)
    if (input.action === 'peek') {
      if (!row) return {}
      const { ticket, message, files } = row
      return { items: structuredClone({ ticket, message, files }) }
    }
    if (!row || row.ticket !== input.ticket || row.busy) throw Error(expired)
    if (input.action === 'finish') {
      this.remove(row)
      return {}
    }
    const selected = selection(row, input.keys)
    if (input.action === 'move') {
      if (
        typeof input.message !== 'string' ||
        input.message.length > 262144 ||
        input.message.includes('\0') ||
        (!selected.length && !input.message.trim())
      )
        throw Error('Check the message before switching accounts.')
      host.move(input.gateway)
      row.gateway = input.gateway
      row.ticket = randomUUID()
      row.files = selected
      row.message = input.message
      this.expire(row)
      this.changed(gateway)
      this.changed(row.gateway)
      return {}
    }
    if (input.action !== 'prepare' || !host.writable()) throw Error('Choose a writable gateway.')
    for (const item of selected) host.files.checkSize(item.bytes)
    row.busy = true
    try {
      const files = await adoptShare(row.folder, selected, {
        ...host,
        writable: () => this.queue.includes(row) && !this.closed && host.writable(),
      })
      return { files }
    } finally {
      row.busy = false
    }
  }
}

// Only a reviewed draft or authenticated App Intent can promote files into
// the existing per-gateway attachment store, with its normal change checks.
async function adoptShare(
  folder: string,
  items: SharedFile[],
  host: Pick<Host, 'files' | 'root' | 'writable'>,
) {
  const created: string[] = []
  try {
    const result = []
    for (const item of items) {
      if (!host.writable()) throw Error(expired)
      host.files.checkSize(item.bytes)
      const dir = join(host.root, 'Attachments', randomUUID())
      await mkdir(dir, { recursive: true, mode: 0o700 })
      created.push(dir)
      const target = join(dir, item.name)
      await copyFile(join(folder, item.key), target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      const file = await host.files.pick(target)
      if (file.bytes !== item.bytes) throw Error(expired)
      result.push(file)
    }
    if (!host.writable()) throw Error(expired)
    return result
  } catch {
    await Promise.all(created.map((path) => rm(path, { recursive: true, force: true }).catch(() => {})))
    throw Error('Could not attach the selected files. Review them and try again.')
  }
}
