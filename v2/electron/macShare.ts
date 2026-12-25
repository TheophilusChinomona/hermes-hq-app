import { randomUUID } from 'node:crypto'
import { constants, existsSync, rmSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readdir, rm, type FileHandle } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { Files } from './files'
import { ShareChoices, type ShareRoute } from './shareChats'
import { sameChat, shareSteps, type ShareChat, type ShareStep } from '../src/shared/macShare'
import type { SharedItems, SharedFile, ShareInput, ShareOps } from '../src/shared/macShare'
import { record, safeName } from '../src/shared/identity'
import { defaultAttachmentMB, megabyte } from '../src/shared/attachmentLimit'

const headerLimit = 2 * 1024 * 1024
const fileLimit = defaultAttachmentMB * megabyte
const expired = 'These items are no longer available. Share them again.'
const invalid = 'Could not read the shared items. Share text, links or up to 10 files.'
const reviewLifetime = 15 * 60 * 1000
// The share sheet stops waiting after a minute. A send that has not begun by then never begins.
const sendWindow = 45_000
export class DuplicateShare extends Error {
  constructor(readonly pending: boolean) {
    super('These items are already being shared.')
  }
}
export function shareTicket(path: string) {
  return /^HQBot-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.hqshare$/i.exec(basename(path))?.[1]
}
/** The sheet's Send. The name keeps HQ in the background while the document is read. */
export function shareSendTicket(path: string) {
  return /^HQBot-Send-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.hqshare$/i.exec(basename(path))?.[1]
}
type Item = SharedItems & {
  /** Set for the sheet's own Send: its one-use destination, when it is too late to begin, and the document it takes back on Cancel. */
  direct?: { choice: string; route: ShareRoute; until: number; document: string; ready?: boolean }
  source: string
  folder: string
  gateway: string
  timer?: ReturnType<typeof setTimeout>
  busy?: boolean
  claimed?: boolean
  prepared?: ShareChat
}
type Host = {
  root: string
  files: Pick<Files, 'checkSize' | 'pick' | 'cleaned'>
  writable: () => boolean
  move: (gateway: string) => void
  owner?: (profile: string) => string | undefined
  chats?: (profile: string) => Promise<ShareChat[]>
  /** The system's own small picture of a file, as a data URL. */
  thumbnail?: (path: string) => Promise<string>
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
  const choice = row.choice
  if (choice !== undefined && (typeof choice !== 'string' || choice.length !== 36)) throw Error(invalid)
  return { message: row.message, files, choice }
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
// A file opened from Finder is untrusted. No file paths, raw destinations,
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
    return { ...items, saved: info.mtimeMs }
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
  readonly choices = new ShareChoices()
  private owners = new WeakMap<Item, { profile: string; owner: string }>()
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
    private asked: (gateway: string, ticket: string) => void = () => {},
    private report: (source: string, step: ShareStep) => void = () => {},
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
  async receive(path: string, gateway: string, resolve?: (route: ShareRoute) => boolean) {
    const sending = shareSendTicket(path)
    const key = (sending ?? shareTicket(path))?.toLowerCase()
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
      const { choice, saved, ...items } = await unpack(path, dir)
      if (this.closed || request.cancelled) throw Error(expired)
      const row: Item = { gateway, source: key, ticket: randomUUID(), folder: dir, ...items }
      if (choice) {
        const route = this.choices.take(choice)
        if (!resolve?.(route)) throw Error(expired)
        const { profile, chat, owner, fresh } = route
        row.gateway = route.gateway
        row.target = { profile, chat, ...(fresh && { fresh }) }
        this.owners.set(row, { profile, owner })
        if (sending) row.direct = { choice, route, document: path, until: Math.min(saved, Date.now()) + sendWindow }
      }
      // Only a destination the sheet was given can be sent to. Anything else needs a review here.
      if (sending && !row.direct) throw Error(expired)
      this.queue.push(row)
      this.received.set(key, Date.now() + reviewLifetime)
      if (this.received.size > 512) this.received.delete(this.received.keys().next().value!)
      dir = undefined
      this.expire(row)
      if (row.direct) this.asked(row.gateway, row.ticket)
      else this.changed(row.gateway)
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
    if (!item.direct) return this.changed(item.gateway)
    // Taken away before anything was sent, or while its answer was still open.
    this.report(item.source, item.claimed ? 'uncertain' : 'failed')
  }
  forget(gateway: string) {
    this.choices.forget(gateway)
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
    const row = this.queue.find(item => item.gateway === gateway && (item.direct ? 'ticket' in input && item.ticket === input.ticket :
      (!item.claimed || (input.action === 'finish' && item.ticket === input.ticket))))
    if (input.action === 'peek') {
      if (!row) return {}
      const { ticket, message, files } = row
      return { items: structuredClone({ ticket, message, files, ...(row.target && { target: row.target }) }) }
    }
    if (input.action === 'pins') return {}
    if (input.action === 'thumbnail') return row?.ticket === input.ticket ? this.thumbnail(row, input.key, host) : {}
    if (!row || row.ticket !== input.ticket || row.busy) throw Error(expired)
    if (row.direct) return this.send(row, row.direct, input, host)
    if (input.action === 'direct' || input.action === 'report') throw Error(expired)
    if (input.action === 'finish') {
      this.remove(row)
      return {}
    }
    if (input.action === 'claim') {
      const { profile, chat } = input.target
      const binding = this.owners.get(row)
      if (!chat || !row.prepared || !sameChat(row.prepared, chat) || !binding || binding.profile !== profile || !host.writable() ||
          binding.owner !== host.owner?.(profile)) throw Error(expired)
      // Once submission begins, a reload or lost receipt must never offer
      // another Send for the same share. Chat recovery owns that decision.
      row.claimed = true
      return {}
    }
    if (input.action === 'recent') {
      const owner = host.owner?.(input.profile)
      if (!owner || !host.chats || !host.writable()) throw Error(expired)
      const chats = await host.chats(input.profile).catch(() => { throw Error('Unable to load recent chats.') })
      if (host.owner?.(input.profile) !== owner || !this.queue.includes(row)) throw Error(expired)
      return { chats }
    }
    if (input.action === 'chats') {
      const owner = host.owner?.(input.profile)
      if (!owner || !host.chats || !host.writable()) throw Error(expired)
      const prior = this.owners.get(row)
      if (prior?.profile === input.profile && owner !== prior.owner) throw Error(expired)
      delete row.prepared
      const binding = { profile: input.profile, owner }
      this.owners.set(row, binding)
      let chats: ShareChat[]
      try { chats = await host.chats(input.profile) }
      catch { throw Error('Unable to load recent chats.') }
      if (row.ticket !== input.ticket || host.owner?.(input.profile) !== owner || !this.queue.includes(row))
        throw Error(expired)
      if (this.owners.get(row) !== binding) throw Error(expired)
      return { chats }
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
      delete row.target
      delete row.prepared
      this.owners.delete(row)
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
      delete row.prepared
      const target = input.target
      const binding = this.owners.get(row)
      const current = () => !target || (binding?.profile === target.profile && !!binding.owner &&
        binding.owner === host.owner?.(target.profile))
      if (!current()) throw Error(expired)
      if (target?.chat) {
        const rows = await host.chats?.(target.profile)
        if (!rows?.some(chat => sameChat(chat, target.chat!))) throw Error(expired)
      }
      const files = await adoptShare(row.folder, selected, {
        ...host,
        writable: () => current() && this.queue.includes(row) && !this.closed && host.writable(),
      })
      row.prepared = target?.chat
      return { files }
    } finally {
      row.busy = false
    }
  }
  /** A picture of one staged file. The system reads it by its ending, so it gets a short-lived named copy. */
  private async thumbnail(row: Item, key: string, host: Host) {
    const file = row.files.find((entry) => entry.key === key)
    if (!file || !host.thumbnail) return {}
    const copy = join(row.folder, 'preview-' + randomUUID() + extname(file.name).slice(0, 17))
    try {
      await copyFile(join(row.folder, file.key), copy, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      const thumbnail = await host.thumbnail(copy)
      return this.queue.includes(row) && thumbnail.length < 400_000 ? { thumbnail } : {}
    } catch {
      return {} // The row keeps its icon.
    } finally {
      await rm(copy, { force: true }).catch(() => {})
    }
  }
  /** One send for the share sheet. The window sends exactly what was shared, where the sheet said, once and in time. */
  private async send(row: Item, direct: NonNullable<Item['direct']>, input: ShareInput, host: Host): Promise<ShareOps['macShare'][1]> {
    const { profile, chat } = row.target!
    const current = () => this.queue.includes(row) && !this.closed && host.writable() &&
      this.owners.get(row)?.owner === host.owner?.(profile) && Date.now() < direct.until
    if (input.action === 'report') {
      const { step } = input
      if (!shareSteps.includes(step) || step === 'sending') throw Error(expired)
      // Once it is claimed, only an answer from the gateway can say that it was not sent.
      if (step === 'sent' && !row.claimed) throw Error(expired)
      clearTimeout(row.timer)
      this.queue = this.queue.filter((entry) => entry !== row)
      void rm(row.folder, { recursive: true, force: true }).catch(() => {})
      if (step === 'busy' || step === 'failed') this.choices.restore(direct.choice, direct.route)
      this.report(row.source, step)
      return {}
    }
    if (row.claimed || !current()) throw Error(expired)
    if (input.action === 'direct') {
      const { ticket, message, files, target } = row
      return { items: structuredClone({ ticket, message, files, target }) }
    }
    if (input.action === 'prepare') {
      row.busy = true
      try {
        for (const item of row.files) host.files.checkSize(item.bytes)
        if (chat && !(await host.chats?.(profile))?.some((entry) => sameChat(entry, chat))) throw Error(expired)
        const files = await adoptShare(row.folder, row.files, { ...host, writable: current })
        direct.ready = true
        return { files }
      } finally {
        row.busy = false
      }
    }
    if (input.action !== 'claim' || !direct.ready || !existsSync(direct.document)) throw Error(expired)
    row.claimed = true
    this.report(row.source, 'sending')
    return {}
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
      result.push(await host.files.cleaned(file))
    }
    if (!host.writable()) throw Error(expired)
    return result
  } catch {
    await Promise.all(created.map((path) => rm(path, { recursive: true, force: true }).catch(() => {})))
    throw Error('Could not attach the selected files. Review them and try again.')
  }
}
