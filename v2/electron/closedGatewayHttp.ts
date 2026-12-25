import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { Hermes } from './gateway'
import { gatewayHttp, type GatewayHttp } from './gatewayHttp'
import type { AuthenticatedFetch } from './remoteTransport'

/** A short-lived service for a gateway without a window. Only Local Hermes needs
 * a live client, which proves the owner before each ticket. Close it after use. */
export function closedGatewayHttp(
  client: GatewayClient,
  remote: AuthenticatedFetch | undefined,
  release: () => void,
): { http: GatewayHttp; close(): void } {
  let started = false
  const owner = {
    client: () => {
      if (!started) {
        started = true
        client.start()
        client.drain()
      }
      return client
    },
    connectionId: () => 1,
    peekClient: () => undefined,
  }
  return {
    http: gatewayHttp(owner as unknown as Hermes, remote),
    close: () => {
      if (started) client.kill()
      release()
    },
  }
}
