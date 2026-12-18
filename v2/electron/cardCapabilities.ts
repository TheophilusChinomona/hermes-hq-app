import type { CardKind } from '../src/shared/chatCards'
import type { GatewayHttp } from './gatewayHttp'

const root = '/api/plugins/hermes-hq-push'
// The add-on withholds these tools until a client that can draw the
// corresponding results checks in. "askCards" is a different, older flag.
const families = [
  ['draftCards', 'drafts', ['draft']],
  ['actCards', 'asks', ['ask']],
  ['alertCards', 'alerts', ['alert']],
  ['shoppingCards', 'shopping', ['shopping', 'order']],
  ['travelCards', 'travel', ['flight', 'hotel']],
] as const

export class CardCapabilities {
  private checks = new Map<string, { until: number; advertised: Set<string> }>()

  constructor(private http: GatewayHttp, private owner: (profile: string) => string | undefined) {}

  async announce(profile: string) {
    const scope = this.owner(profile)
    if (!scope) return
    const previous = this.checks.get(scope)
    if (previous && previous.until > Date.now()) return
    const check = { until: Date.now() + 60_000, advertised: previous?.advertised ?? new Set<string>() }
    this.checks.set(scope, check)
    const status = await this.http({ profile, path: root + '/status', timeout: 8000 })
    if (status.ok === false || scope !== this.owner(profile)) return
    for (const [flag, path] of families) {
      if (typeof status[flag] === 'boolean') check.advertised.add(flag)
      if (status[flag] !== true || status[flag + 'Shown'] === true) continue
      if (scope !== this.owner(profile)) return
      // Each feature is optional. A partial upgrade must not prevent
      // discovery of the other families or block opening the conversation.
      await this.http({ profile, path: root + '/' + path + '/cards', method: 'PUT', timeout: 8000 })
        .catch(() => undefined)
    }
  }

  async verify(profile: string, kind: CardKind) {
    const scope = this.owner(profile)
    const flag = families.find(([, , kinds]) => kinds.some(k => k === kind))?.[0]
    if (!scope) throw Error('Reopen the original account before answering.')
    // Custom tools and older gateways don't advertise these flags. Once
    // a gateway does, a saved card cannot override a later opt-out.
    if (!flag || !this.checks.get(scope)?.advertised.has(flag)) return
    const status = await this.http({ profile, path: root + '/status', timeout: 8000 })
    if (scope !== this.owner(profile) || status.ok === false || status[flag] !== true)
      throw Error('This card is no longer available. Refresh the conversation.')
  }
}
