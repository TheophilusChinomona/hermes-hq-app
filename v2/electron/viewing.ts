import { randomUUID } from 'node:crypto'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

export type Viewing = { profile: string; session: string }

// The add-on keys viewing leases by device, independently of APNs registration.
// A window owns its own opaque id so a late withdrawal cannot clear a new window.
export class ViewingLease {
  private readonly device = randomUUID()
  private route = 'hermes-hq-push'
  private reported?: Viewing
  private desired?: Viewing
  private retryAt = 0
  private serial = Promise.resolve()
  constructor(
    private http: GatewayHttp,
    private active: () => boolean,
  ) {}

  update(target?: Viewing) {
    if (
      target &&
      (typeof target.profile !== 'string' ||
        !/^[a-zA-Z0-9_.-]{1,64}$/.test(target.profile) ||
        target.profile === 'all' ||
        typeof target.session !== 'string' ||
        !target.session ||
        !/^[A-Za-z0-9_.:@-]{1,200}$/.test(target.session))
    )
      target = undefined
    this.desired = target
    this.serial = this.serial
      .then(async () => {
        if (this.desired !== target) return
        const current = () => !!target && this.desired === target && this.active()
        const put = current() && Date.now() >= this.retryAt
        const chat = put ? target : this.reported
        if (!chat) return
        const routes = [this.route, this.route === 'hermes-hq-push' ? 'dispatch-push' : 'hermes-hq-push']
        for (const route of routes) {
          if (put && !current()) return
          try {
            await this.http({
              profile: chat.profile,
              path: '/api/plugins/' + route + '/viewing/' + this.device,
              method: put ? 'PUT' : 'DELETE',
              timeout: 5000,
              ...(put ? { body: { profile: chat.profile, session: chat.session, ttl: 45 }, current } : {}),
            })
            this.route = route
            this.reported = put ? chat : undefined
            return
          } catch (error) {
            if (error instanceof GatewayHttpError && error.status === 404) continue
            if (error instanceof GatewayHttpError && error.status === 405) break
            // A timeout can follow a successful write. Withdraw it on the next blur.
            if (put) this.reported = chat
            return
          }
        }
        this.retryAt = Date.now() + 3600_000
        this.reported = undefined
      })
      .catch(() => {})
    return this.serial
  }
}
