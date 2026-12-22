import { unconfirmedDelivery } from '../src/shared/linkedBots'
import type { LinkedClient } from './linkedChat'
import type { GatewaySourceBroker } from './gatewaySourceBroker'

/** All methods are bound to one main-owned transport. No renderer-provided
 * method/host/path is accepted here. Recheck before and after each adapter call. */
export function conversationClient(broker: GatewaySourceBroker, account: string, id: string,
  create: (id: string, check: () => void) => LinkedClient): LinkedClient {
  const lease = broker.conversation(id, create)
  return new Proxy(lease.client, {
    get(target, key) {
      if (key === 'owner') return { account, generation: lease.generation }
      if (key === 'check') return lease.check
      if (key === 'close') return () => { lease.close(); target.close() }
      const method = Reflect.get(target, key)
      if (typeof method !== 'function') return method
      // Projecting a read-only update must still close active recording UI
      // when a permission change has already revoked the adapter.
      if (key === 'supportsSide') return () => {
        try { lease.check() } catch { return false }
        return target.supportsSide?.() === true
      }
      return async (...args: unknown[]) => {
        let returned = false
        try {
          return await lease.run(async client => {
            const result = await Reflect.apply(Reflect.get(client, key), client, args)
            returned = true
            return result
          })
        } catch (error) {
          if (key === 'send' && returned) throw Error(unconfirmedDelivery)
          throw error
        }
      }
    },
  })
}
