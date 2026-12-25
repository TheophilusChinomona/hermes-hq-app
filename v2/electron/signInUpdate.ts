import type { SignInUpdate, SignInUpdateRequest } from '../src/shared/gateways'
import { responseJSON, type GatewayHttp, type HttpRequest } from './gatewayHttp'
import * as maintenance from './maintenance'
import { olderRelease } from './remoteAuth'
import type { AuthenticatedFetch } from './remoteTransport'

/** Requests to a gateway that was just signed in to and has no window yet. */
export function signedInHttp(send: AuthenticatedFetch): GatewayHttp {
  return async ({ path, method = 'GET', query, body, timeout = 15000 }: HttpRequest) =>
    responseJSON(
      await send(path + (query ? '?' + new URLSearchParams(query) : ''), {
        method,
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(timeout),
        ...(body === undefined
          ? {}
          : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      }),
    )
}

/**
 * Updating a gateway whose Hermes is too old, before its window opens. Only a gateway signed in to from
 * this window can be named, and each step runs the same checked maintenance calls as Gateway maintenance.
 */
export class SignInUpdates {
  private gateways = new Map<string, GatewayHttp>()
  constructor(private locked: (gateway: string) => boolean = () => false) {}
  add(gateway: string, send: AuthenticatedFetch) {
    this.gateways.set(gateway, signedInHttp(send))
  }
  clear() {
    this.gateways.clear()
  }
  async run(q: SignInUpdateRequest): Promise<SignInUpdate> {
    const http = this.gateways.get(q.gateway)
    if (!http) throw Error('Sign in to this gateway again.')
    if (q.action === 'release') {
      const older = olderRelease(await http({ profile: 'default', path: '/api/status', timeout: 10000 }))
      return { older: older ?? null }
    }
    if (q.action === 'check') return { check: await maintenance.checkUpdate(http, true) }
    if (q.action === 'status')
      return {
        status: await maintenance.operationStatus(http, {
          profile: 'default',
          operation: 'hermes-update',
          pid: q.run?.pid,
          actionId: q.run?.actionId,
        }),
      }
    if (this.locked(q.gateway)) throw Error('Read-only gateway. Open Gateways to allow changes.')
    if (q.action === 'cancel') {
      await maintenance.changeUpdate(http, { action: 'cancel', actionId: q.actionId })
      return {}
    }
    if (q.action !== 'start' || typeof q.review !== 'string') throw Error('Choose a valid update step.')
    return {
      run: await maintenance.runMaintenance(http, {
        profile: 'default',
        operation: 'hermes-update',
        review: q.review,
      }),
    }
  }
}
