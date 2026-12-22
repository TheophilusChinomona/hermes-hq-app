import { randomUUID } from 'node:crypto'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import type { Viewing } from '../src/shared/types'

type Target = Viewing & { owner: string }
type Slot = { device: string; reported?: Target; route?: string }
const same = (a: Target, b: Target) =>
  a.profile === b.profile && a.session === b.session && a.owner === b.owner

// One reporter per window. Keep the device attached to its saved chat when a
// docked reply becomes an overlay or moves into the main pane.
export class ViewingLease {
  private readonly slots: Slot[] = [{ device: randomUUID() }, { device: randomUUID() }]
  private route = 'hermes-hq-push'
  private retryAt = 0
  private revision = 0
  private retired = false
  private serial = Promise.resolve()
  constructor(
    private http: GatewayHttp,
    private active: () => boolean,
    private owner: (profile: string) => string | undefined,
  ) {}

  private scope(profile: string) {
    try { return this.owner(profile) } catch { return undefined }
  }

  update(chats: Viewing[] = []) {
    if (this.retired) return this.serial
    if (!Array.isArray(chats) || chats.length > 2 || chats.some(chat =>
      !chat || typeof chat.profile !== 'string' || typeof chat.session !== 'string' ||
      !/^[a-zA-Z0-9_.-]{1,64}$/.test(chat.profile) || chat.profile === 'all' ||
      !/^[A-Za-z0-9_.:@-]{1,200}$/.test(chat.session)))
      throw Error('Choose a saved Bot conversation.')

    // Capture authority at admission, never after waiting behind an older PUT.
    const revision = ++this.revision
    const targets: Target[] = []
    if (chats.length && this.active()) for (const { profile, session } of chats) {
      const owner = this.scope(profile)
      if (owner && !targets.some(t => t.profile === profile && t.session === session))
        targets.push({ profile, session, owner })
    }
    this.serial = this.serial.then(async () => {
      if (revision !== this.revision) return
      for (const slot of this.slots) {
        const prior = slot.reported
        if (prior && (!targets.some(t => same(t, prior)) || !this.active() ||
            prior.owner !== this.scope(prior.profile))) await this.withdraw(slot)
      }
      for (const target of targets) {
        const current = () => revision === this.revision && !this.retired && this.active() &&
          this.scope(target.profile) === target.owner
        if (!current() || Date.now() < this.retryAt) continue
        const slot = this.slots.find(s => s.reported && same(s.reported, target)) ??
          this.slots.find(s => !s.reported)
        if (!slot) continue
        const routes = [this.route, this.route === 'hermes-hq-push' ? 'dispatch-push' : 'hermes-hq-push']
        for (const route of routes) {
          if (!current()) break
          // Even a lost response may have established the lease.
          slot.reported = target
          slot.route = route
          try {
            await this.http({
              profile: 'default', path: '/api/plugins/' + route + '/viewing/' + slot.device,
              method: 'PUT', timeout: 5000, current,
              body: { profile: target.profile, session: target.session, ttl: 45 },
            })
            this.route = route
          } catch (error) {
            if (error instanceof GatewayHttpError && [404, 405].includes(error.status)) {
              slot.reported = undefined
              if (error.status === 404 && route === routes[0]) continue
              this.retryAt = Date.now() + 3600_000
            }
          }
          if (!current()) await this.withdraw(slot)
          break
        }
      }
    }).catch(() => {})
    return this.serial
  }

  private async withdraw(slot: Slot) {
    const old = slot.reported
    slot.reported = undefined
    if (!old) return
    const current = () => this.scope(old.profile) === old.owner
    if (!current()) return
    try {
      await this.http({ profile: 'default', path: '/api/plugins/' + slot.route + '/viewing/' + slot.device,
        method: 'DELETE', timeout: 5000, current })
    } catch { /* A disconnected lease also expires after 45 seconds. */ }
  }

  retire() {
    const pending = this.update()
    this.retired = true
    return pending
  }
}
