import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Notification } from 'electron'
import { PrivateRecord, type SecureCipher } from './privateRecord'
import {
  categories,
  matchesNotice,
  noticeCategory,
  noticeKey,
  fingerprint,
  type Category,
  noticeTargets,
  type Notice,
  type NoticeTarget,
  type ClearNotices,
} from '../src/shared/notifications'

type Target = {
  gateway: string
  scope: string
  generation: string
  profile: string
  sid?: string
  task?: string
  delivery?: boolean
  mail?: boolean
  open?: NoticeTarget
  item?: string
  category: Category
}
type Entry = Target & {
  id: string
  expires: number
  at: number
  key: string
  stamp: string
  eventId?: string
}
type History = { id: string; on(name:'click'|'action'|'reply'|'close', listener: () => void): unknown }
const day = 86400000
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const stringField = (v: unknown, limit = 512) =>
  typeof v === 'string' && v.length <= limit && !/[\0\r\n]/.test(v)
const hash = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
function valid(value: unknown): value is Entry[] {
  return (
    Array.isArray(value) &&
    value.length <= 300 &&
    value.every(
      (e: Entry) =>
        e &&
        typeof e === 'object' &&
        typeof e.id === 'string' &&
        /^hq\.notice\.[a-f0-9-]{36}$/.test(e.id) &&
        stringField(e.gateway) &&
        stringField(e.generation) &&
        hash(e.scope) &&
        hash(e.key) &&
        hash(e.stamp) &&
        (!e.eventId || hash(e.eventId)) &&
        stringField(e.profile) &&
        !!e.profile &&
        (e.sid === undefined || stringField(e.sid, 2048)) &&
        (e.task === undefined || stringField(e.task)) &&
        (e.delivery === undefined || typeof e.delivery === 'boolean') &&
        (e.mail === undefined || typeof e.mail === 'boolean') &&
        (e.open === undefined || noticeTargets.includes(e.open)) &&
        (e.item === undefined || stringField(e.item)) &&
        Object.hasOwn(categories, e.category) &&
        Number.isSafeInteger(e.at) &&
        Number.isSafeInteger(e.expires) &&
        e.expires <= e.at + day,
    )
  )
}
export type RestoredAlert = Pick<Target, 'profile' | 'sid' | 'task' | 'delivery' | 'mail' | 'open' | 'item' | 'generation' | 'category'>
type Context = { gateway: string; scope: string; generation: (profile: string) => string }
export type AlertRouteBook = ReturnType<NotificationRoutes['bind']>

// Notification Center receives a random id. Keep only short-lived, encrypted
// destinations, never alert text, instructions, credentials or decision data.
// Restored buttons can only navigate to a fresh review, even after a crash.
export class NotificationRoutes {
  private store: PrivateRecord<Entry[]>
  private rows: Entry[] = []
  private previous = new Map<string, History>()
  private ready = false
  private expiry?: ReturnType<typeof setTimeout>
  constructor(
    root: string,
    cipher: SecureCipher,
    private remove: (keys: string[]) => void,
    private open: (gateway: string, scope: string, route: RestoredAlert) => boolean,
  ) {
    this.store = new PrivateRecord(join(root, 'notification-routes.bin'), cipher, valid)
  }
  load() {
    if (this.ready) return
    try {
      this.rows = this.store.read() ?? []
      this.ready = true
      this.prune()
      this.arm()
    } catch {
      /* A locked Keychain must not stop notifications in the live app. */
    }
  }
  private arm() {
    clearTimeout(this.expiry)
    if (!this.rows.length) return
    const delay = Math.max(1, Math.min(...this.rows.map((r) => r.expires)) - Date.now())
    this.expiry = setTimeout(() => {
      this.prune()
      this.arm()
    }, delay)
    this.expiry.unref()
  }
  private save() {
    this.arm()
    if (!this.ready) return
    try {
      if (this.rows.length) this.store.write(this.rows)
      else this.store.clear()
    } catch {
      /* Keep the current window's delivery usable. */
    }
  }
  private drop(match: (row: Entry) => boolean, withdraw = true) {
    const old = this.rows.filter(match)
    if (!old.length) return
    this.rows = this.rows.filter((row) => !old.includes(row))
    for (const row of old) this.previous.delete(row.id)
    if (withdraw)
      try {
        this.remove(old.map((r) => r.id))
      } catch {
        /* Notification Center may be offline. */
      }
    this.save()
  }
  private prune() {
    const now = Date.now()
    this.drop((r) => r.expires <= now || r.at > now + 60000)
  }
  forget(gateway: string) {
    this.load()
    this.drop((r) => r.gateway === gateway)
  }
  bind(ctx: Context) {
    this.load()
    this.drop(
      (r) =>
        r.gateway === ctx.gateway && (r.scope !== ctx.scope || r.generation !== ctx.generation(r.profile)),
    )
    const owns = (r: Entry) => r.gateway === ctx.gateway && r.scope === ctx.scope
    return {
      remember: (n: Notice) => {
        if (n.test || !n.profile || !this.ready) return
        this.prune()
        const now = Date.now(),
          key = digest(noticeKey(n)),
          stamp = digest(fingerprint(n))
        const generation = ctx.generation(n.profile)
        const match = (r: Entry) => owns(r) && key === r.key
        if (
          !n.task &&
          this.rows.some(
            (r) => match(r) && generation === r.generation && stamp === r.stamp && now - r.at < 300000,
          )
        )
          return false
        const row: Entry = {
          gateway: ctx.gateway,
          scope: ctx.scope,
          generation,
          profile: n.profile,
          sid: n.sid,
          task: n.task,
          delivery: n.delivery,
          mail: n.mail,
          ...(n.open ? { open: n.open } : {}),
          ...(n.item ? { item: n.item } : {}),
          category: noticeCategory(n),
          eventId: n.eventId ? digest(n.eventId) : undefined,
          id: 'hq.notice.' + randomUUID(),
          expires: Math.trunc(Math.min(now + day, n.expires ?? now + day)),
          at: now,
          key,
          stamp,
        }
        if (!valid([row]) || row.expires <= now) return
        this.drop(match)
        if (this.rows.length >= 300) this.drop((r) => r === this.rows[0])
        this.rows.push(row)
        this.save()
        return row.id
      },
      clear: (target: ClearNotices) => {
        const compared = { ...target, eventId: target.eventId ? digest(target.eventId) : undefined }
        this.drop((r) => owns(r) && matchesNotice({ ...r, title: '', detail: '' }, compared))
      },
      withdraw: (n: Notice) => {
        const key = digest(noticeKey(n))
        this.drop((r) => owns(r) && r.key === key)
      },
      cancel: (id: string) => this.drop((r) => owns(r) && r.id === id, false),
      keep: (n: Notification) => this.attach(n),
    }
  }
  activate(id: string) {
    const row = this.rows.find((r) => r.id === id)
    if (!row) return false
    this.drop((r) => r === row)
    const { gateway, scope, profile, sid, category, task, delivery, mail, open, item, generation, expires } = row
    if (expires <= Date.now()) return false
    try {
      return this.open(gateway, scope, { profile, sid, category, task, delivery, mail, generation,
        ...(open ? { open } : {}), ...(item ? { item } : {}) })
    } catch {
      return false
    }
  }
  attach(notification: History) {
    const { id } = notification
    if (!this.rows.some((r) => r.id === id) || this.previous.has(id)) return false
    this.previous.set(id, notification)
    const clicked = () => {
      this.activate(id)
    }
    notification.on('click', clicked)
    notification.on('action', clicked)
    notification.on('reply', clicked)
    notification.on('close', () => this.drop((r) => r.id === id, false))
    return true
  }
}
