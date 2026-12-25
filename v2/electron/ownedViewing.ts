import { ViewingLease } from './viewing'
import type { GatewayHttp } from './gatewayHttp'
import type { Viewing } from '../src/shared/types'

export type ViewingOwner = {
  key: string
  http: GatewayHttp
  owner(profile: string): string | undefined
  current(): boolean
  read?(current: () => boolean): Promise<void>
}

/** Select the transport for the existing window reporter, not a second beat.
 * Fence a superseded owner immediately and drain its lease before replacement. */
export class OwnedViewing {
  private lease?: ViewingLease
  private selected?: ViewingOwner
  private desired?: ViewingOwner
  private serial = Promise.resolve()
  private revision = 0
  private retired = false
  private retiring = new Map<string, Promise<void>>()
  private drain(key: string | undefined, lease: ViewingLease | undefined) {
    if (!key || !lease) return Promise.resolve()
    const pending = lease.retire().finally(() => {
      if (this.retiring.get(key) === pending) this.retiring.delete(key)
    })
    this.retiring.set(key, pending)
    return pending
  }
  constructor(private active: () => boolean, private host: ViewingOwner) {}

  update(chats: Viewing[] = [], owner = this.desired ?? this.host) {
    if (this.retired) return this.serial
    this.desired = owner
    const revision = ++this.revision
    // Clear intent synchronously, including a PUT waiting on an HTTP fallback.
    if (!chats.length || this.selected?.key !== owner.key) void this.lease?.update([])
    this.serial = this.serial.then(async () => {
      if (revision !== this.revision) return
      if (this.selected?.key !== owner.key) {
        const old = this.lease
        const key = this.selected?.key
        this.lease = undefined
        this.selected = undefined
        await this.drain(key, old)
        if (revision !== this.revision || this.retired) return
        this.selected = owner
        this.lease = new ViewingLease(owner.http,
          () => this.desired?.key === owner.key && this.active() && owner.current(), owner.owner)
      }
      if (revision !== this.revision || this.retired) return
      await this.lease!.update(chats.map(({profile,session}) => ({profile,session})))
      if (chats.length && revision === this.revision && this.active() && owner.current())
        await owner.read?.(() => revision === this.revision && !this.retired && this.active() && owner.current())
    }).catch(() => {})
    return this.serial
  }

  release(token: string) {
    const belongs = (key: string) => key.startsWith(token + ':')
    const pending = [...this.retiring].filter(([key]) => belongs(key)).map(([,done]) => done)
    if (!this.selected?.key || !belongs(this.selected.key)) {
      if (this.desired && belongs(this.desired.key)) { ++this.revision; this.desired = undefined }
      return Promise.all(pending).then(() => {})
    }
    ++this.revision
    this.desired = undefined
    const key = this.selected.key
    this.selected = undefined
    const old = this.lease
    this.lease = undefined
    const drained = this.drain(key, old)
    this.serial = this.serial.then(() => Promise.all([...pending, drained])).then(() => {})
    return this.serial
  }

  retire() {
    const pending = this.update([])
    this.retired = true
    return pending.then(() => this.lease?.retire())
  }
}
