import { join } from 'node:path'
import type { GatewayAccounts } from './accounts'
import { savedGateway } from './botTransfer'
import type { VaultCipher } from './continuity'
import type { Hermes } from './gateway'
import { pluginSocket, type ConnectPlugin } from './pluginSocket'
import { shellConsent, type ShellConsent } from './shells'
import { shellRoute } from '../src/shared/shells'

export type ShellMachine = { id: string; name: string }
/** Other saved gateways a Terminal tab can open on, without switching to them. */
export interface ShellMachines {
  /** Gateways a shell can open on now. */
  list(): ShellMachine[]
  name(id: string): string
  /** The sign-in saved for this gateway, or nothing once it is removed. */
  owner(id: string): string | undefined
  /** The permission and lock that gateway's own Terminal page uses. */
  consent(id: string): ShellConsent
  confirm(id: string): boolean
  status(id: string): Promise<Record<string, unknown>>
  dial(id: string): ConnectPlugin
  /** No tab of this window uses it any more. */
  release(id: string): void
  /** A permission was withdrawn: every window checks its tabs. */
  changed(): void
}

type Deps = {
  self: string
  root: string
  accounts: Pick<GatewayAccounts, 'list' | 'session' | 'base' | 'name'>
  cipher: VaultCipher
  hermes: Hermes
  identity(id: string): string
  /** Asleep, or read-only for HQ. */
  blocked(id: string): boolean
  /** The Terminal of a window that is already open on that gateway. */
  open(id: string): ShellConsent | undefined
  confirm(id: string): boolean
  release(id: string): void
  changed(): void
}
export function shellMachines(deps: Deps): ShellMachines {
  const { accounts, self } = deps
  const saved = () => accounts.list().gateways.filter((gateway) => gateway.id !== self && gateway.engine !== 'openclaw')
  // This computer's own Terminal still opens while the saved gateways are locked in Keychain.
  const readable = () => { try { return saved() } catch { return [] } }
  const refuse = (id: string) => { if (deps.blocked(id)) throw Error('This gateway is asleep or read-only.') }
  return {
    list: () => readable().filter(({ id }) => !deps.blocked(id)).map(({ id, name }) => ({ id, name })),
    name: (id) => readable().find((gateway) => gateway.id === id)?.name ?? '',
    owner: (id) => saved().some((gateway) => gateway.id === id) ? deps.identity(id) : undefined,
    consent: (id) => deps.open(id) ?? shellConsent(join(deps.root, 'gateways', id), deps.cipher, deps.identity(id)),
    confirm: deps.confirm,
    status: (id) => savedGateway(accounts.session(id).authenticatedFetch)({ path: shellRoute.replace(/terminal$/, 'status'), timeout: 12_000 }),
    dial: (id) => {
      const connect = pluginSocket(deps.hermes, () => {
        const session = accounts.session(id)
        return { base: accounts.base(id), authenticatedFetch: session.authenticatedFetch, access: session.access, ssh: session.ssh?.socket }
      })
      return async (path, limit, params) => { refuse(id); return connect(path, limit, params) }
    },
    release: deps.release,
    changed: deps.changed,
  }
}
