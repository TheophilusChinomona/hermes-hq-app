import { createHash, randomUUID } from 'node:crypto'
import { constants, type BigIntStats } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { megabyte } from '../src/shared/attachmentLimit'
import { AttachmentQueue } from '../src/shared/attachmentQueue'
import { attachmentOf } from '../src/shared/messages'
import type { Message } from '../src/shared/types'

type Ticket = {
  path: string
  digest: string
  mime: string
  current: () => boolean
  page: { remaining: number }
  accepted?: boolean
  pending?: Promise<string | undefined>
}
type Verified = { stamp: string; url: string }
const stamp = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')

// Tickets live only in the owning window. A renderer can ask for a ticket
// it received in local history, never supply a path, MIME type or cache root.
export class HistoryThumbnails {
  private tickets = new Map<string, Ticket>()
  private cache = new Map<string, Verified>()
  private cachedBytes = 0
  private reads = new AttachmentQueue(2)

  constructor(private limit: () => number) {}

  // Only inspect the transcript here. No filesystem work before first paint.
  offer(rows: Message[], home: string | undefined, current: () => boolean) {
    if (!home || !isAbsolute(home)) return
    const root = join(home, 'cache', 'documents', 'native-inputs') + sep
    const page = { remaining: 8 * megabyte }
    for (const row of rows) {
      if (row.role !== 'user') continue
      for (const file of row.files ?? []) {
        const { path, mime } = file
        if (!path?.startsWith(root) || !mime.startsWith('image/') || mime !== attachmentOf(path).mime)
          continue
        const match = /^([a-f0-9]{64})[\\/][^/\\\x00-\x1f]+$/.exec(path.slice(root.length))
        if (!match) continue
        const id = randomUUID()
        this.tickets.set(id, { path, mime, digest: match[1], current, page })
        if (this.tickets.size > 2048) this.tickets.delete(this.tickets.keys().next().value!)
        file.thumbnail = id
      }
    }
  }

  clear() {
    this.tickets.clear()
    this.cache.clear()
    this.cachedBytes = 0
  }

  /** Where an offered picture lives. For the encrypted offline copy only. */
  place(id: string) {
    return this.tickets.get(id)?.path
  }

  resolve(id: string) {
    const ticket = this.tickets.get(id)
    if (!ticket || !ticket.current()) return
    if (!ticket.pending) {
      const current = () => this.tickets.get(id) === ticket && ticket.current()
      ticket.pending = this.reads
        .run(() => this.load(ticket, current))
        .catch(() => undefined) // A cache miss leaves the ordinary chip.
        .finally(() => {
          ticket.pending = undefined
        })
    }
    return ticket.pending
  }

  private async load(ticket: Ticket, current: () => boolean) {
    const { path, page } = ticket
    if (!current() || (!ticket.accepted && !page.remaining) || (await realpath(path)) !== path) return
    const info = await stat(path, { bigint: true })
    const size = Number(info.size)
    const fits = () =>
      size > 0 && size <= Math.min(3 * megabyte, this.limit()) && (ticket.accepted || size <= page.remaining)
    if (!current() || !info.isFile() || !fits()) return
    const identity = stamp(info)
    const cached = this.cache.get(path)
    const url = cached?.stamp === identity ? cached.url : await this.verify(ticket, size, identity, current)
    // Other tickets may have finished while this read was in flight.
    if (!url || !current() || !fits()) return
    if (!ticket.accepted) {
      page.remaining -= size
      ticket.accepted = true
    }
    this.cachedBytes -= this.cache.get(path)?.url.length ?? 0
    this.cache.delete(path)
    this.cache.set(path, { stamp: identity, url })
    this.cachedBytes += url.length
    while (this.cache.size > 64 || this.cachedBytes > 16 * megabyte) {
      const oldest = this.cache.keys().next().value!
      this.cachedBytes -= this.cache.get(oldest)!.url.length
      this.cache.delete(oldest)
    }
    return url
  }

  private async verify(
    { path, digest, mime }: Ticket,
    size: number,
    identity: string,
    current: () => boolean,
  ) {
    // Refuse a swapped link or device. Read at most the approved size,
    // even when another process appends to the file after stat.
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    try {
      if (stamp(await handle.stat({ bigint: true })) !== identity || !current()) return
      const data = Buffer.alloc(size)
      let offset = 0
      while (offset < size) {
        const { bytesRead } = await handle.read(data, offset, size - offset)
        if (!bytesRead || !current()) return
        offset += bytesRead
      }
      if (
        stamp(await handle.stat({ bigint: true })) !== identity ||
        (await realpath(path)) !== path ||
        stamp(await stat(path, { bigint: true })) !== identity ||
        !current() ||
        createHash('sha256').update(data).digest('hex') !== digest
      )
        return
      return 'data:' + mime + ';base64,' + data.toString('base64')
    } finally {
      await handle.close()
    }
  }
}
