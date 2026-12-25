import type { CardKind } from '../src/shared/chatCards'
import { paymentsAvailable } from '../src/shared/payments'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

const root = '/api/plugins/hermes-hq-push'
// The add-on withholds these tools until a client that can draw the
// corresponding results checks in. "askCards" is a different, older flag.
const families = [
  ['draftCards', 'drafts', ['draft']],
  ['actCards', 'asks', ['ask']],
  ['alertCards', 'alerts', ['alert']],
  ['shoppingCards', 'shopping', ['shopping', 'order']],
  ['travelCards', 'travel', ['flight', 'hotel']],
  // Orders over twenty items, only once an app that shows every line checks in.
  ['shoppingLongOrders', 'shopping/long', []],
] as const

type Scope = (profile: string) => string | undefined
type Check = {
  owner: string
  connection: string
  until: number
  advertised: Set<string>
  acknowledged: Set<string>
  observed?: Map<string, string>
  version?: string
  status?: Promise<void>
  pending?: Promise<void>
}

export class CardCapabilities {
  private checks = new Map<string, Check>()

  constructor(private http: GatewayHttp, private owner: Scope, private connection: Scope = owner) {}

  async announce(profile: string, force = false) {
    const owner = this.owner(profile)
    const connection = this.connection(profile)
    if (!owner || !connection) return
    const previous = this.checks.get(profile)
    const sameOwner = previous?.owner === owner
    const sameConnection = sameOwner && previous.connection === connection
    if (sameConnection && (previous.pending || (!force && previous.until > Date.now()))) return previous.pending
    const check: Check = {
      owner, connection, until: Date.now() + 60_000,
      // Remember the requirement to verify across reconnects. An old
      // acknowledgement, on the other hand, belongs to exactly one socket.
      advertised: new Set(sameOwner ? previous.advertised : []),
      acknowledged: new Set(sameConnection && !force ? previous.acknowledged : []),
      version: sameConnection ? previous.version : undefined,
    }
    this.checks.set(profile, check)
    const current = () => this.checks.get(profile) === check && this.owner(profile) === check.owner &&
      this.connection(profile) === check.connection
    const status = this.discover(profile, check, current)
    check.status = status.then(() => {}, () => {})
    check.pending = status.then(async enabled => {
      if (!enabled) return
      for (const [flag, path] of families) {
        if (!current()) return
        if (enabled[flag] !== true || check.acknowledged.has(flag)) continue
        // Without payments, the add-on should not offer this app its checkout tools.
        if (path.startsWith('shopping') && !paymentsAvailable()) continue
        try {
          const reply = await this.http({
            profile, path: root + '/' + path + '/cards', method: 'PUT', timeout: 8000, current,
          })
          if (current() && reply.ok !== false && (reply.ok === true || reply[flag + 'Shown'] === true))
            check.acknowledged.add(flag)
        } catch (error) {
          // A partial upgrade must not prevent discovery of the other families.
          if (!(error instanceof GatewayHttpError && error.status === 404)) check.until = Date.now() + 60_000
        }
      }
    }).finally(() => { check.pending = undefined })
    return check.pending
  }

  private async discover(profile: string, check: Check, current: () => boolean) {
    const status = await this.http({ profile, path: root + '/status', timeout: 8000, current }).catch(error => {
      if (error instanceof GatewayHttpError && error.status === 404) {
        check.acknowledged.clear()
        check.until = Date.now() + 300_000
        return
      }
      throw error
    })
    if (!status || !current() || status.ok === false) return
    const version = typeof status.version === 'string' ? status.version : undefined
    if (version !== check.version) check.acknowledged.clear()
    check.version = version
    check.until = Date.now() + 300_000
    // Record all advertised flags before waiting on the first optional PUT.
    check.observed = new Map()
    for (const [flag] of families) {
      check.observed.set(flag, this.state(status, flag))
      if (typeof status[flag] === 'boolean') check.advertised.add(flag)
      if (status[flag] !== true || status[flag + 'Shown'] === false) check.acknowledged.delete(flag)
      else if (status[flag + 'Shown'] === true) check.acknowledged.add(flag)
    }
    return status
  }

  private state(status: Record<string, unknown>, flag: string) {
    return status[flag] === false ? 'Off' : status[flag] !== true ? 'Unavailable' :
      status[flag + 'Shown'] === true ? 'Working' : 'Needs repair'
  }

  async report(profile: string, repair: boolean) {
    const owner = this.owner(profile), connection = this.connection(profile)
    const current = () => !!owner && !!connection && owner === this.owner(profile) && connection === this.connection(profile)
    if (!current()) throw Error('Reconnect to this bot with write access to check cards.')
    // Long orders are part of 'Products and orders', not a row of their own.
    const titles = ['Message drafts', 'Action choices', 'Message alerts', 'Products and orders', 'Flights and hotels']
    if (!repair) {
      const status = await this.http({ profile, path: root + '/status', timeout: 8000, current })
      if (!current() || status.ok === false) throw Error('Could not check this gateway.')
      return titles.map((title, i) => ({ title, state: this.state(status, families[i][0]) }))
    }
    await this.announce(profile, true)
    if (!current()) throw Error('Reopen this bot and check again.')
    const check = this.checks.get(profile)
    if (!check?.observed || check.connection !== connection || check.owner !== owner)
      throw Error('Could not check this gateway.')
    return titles.map((title, i) => {
      const flag = families[i][0]
      const state = check.observed?.get(flag) ?? 'Unavailable'
      return { title, state: state === 'Needs repair' && check.acknowledged.has(flag) ? 'Restored' : state }
    })
  }

  async verify(profile: string, kind: CardKind) {
    const owner = this.owner(profile)
    const connection = this.connection(profile)
    const flag = families.find(([, , kinds]) => (kinds as readonly CardKind[]).includes(kind))?.[0]
    if (!owner || !connection) throw Error('Reopen the original account before answering.')
    // Custom tools and older gateways don't advertise these flags. Once
    // a gateway does, a saved card cannot override a later opt-out.
    const check = this.checks.get(profile)
    if (!flag || check?.owner !== owner) return
    const current = () => owner === this.owner(profile) && connection === this.connection(profile)
    if (!check.advertised.has(flag) && check.connection === connection) await check.status
    if (!current()) throw Error('Reopen the original account before answering.')
    if (!check.advertised.has(flag)) return
    const status = await this.http({ profile, path: root + '/status', timeout: 8000, current })
    if (!current() || status.ok === false || status[flag] !== true)
      throw Error('This card is no longer available. Refresh the conversation.')
  }
}
