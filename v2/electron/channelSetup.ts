import { randomUUID } from 'node:crypto'
import { string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { GatewayHttp } from './gatewayHttp'
type Input = { profile: string } & (
  | { action: 'test'; platform: string }
  | { action: 'start'; name: string }
  | { action: 'status' | 'cancel' | 'apply'; ticket: string; users?: string[] }
)
type Result = {
  message: string
  ticket?: string
  url?: string
  ready?: boolean
  owner?: string
  username?: string
  expires?: number
  /** Saved, and the gateway did not restart by itself. */
  restart?: boolean
}
type Pending = { id: string; profile: string; expires: number; ready?: boolean; applying?: boolean }
const root = '/api/messaging/telegram/onboarding/'
export function channelSetup(http: GatewayHttp) {
  const pairs = new Map<string, Pending>()
  return async (q: Input): Promise<Result> => {
    const { profile, action } = q
    if (action === 'test') {
      if (typeof q.platform !== 'string' || !/^\w[\w-]{0,79}$/.test(q.platform))
        throw Error('Choose a messaging platform.')
      const result = await http({
        profile,
        path: '/api/messaging/platforms/' + q.platform + '/test',
        method: 'POST',
        timeout: 45000,
      })
      const message = maskSecrets(string(result.message)).slice(0, 700)
      if (result.ok !== true) throw Error(message || 'Unable to verify this channel.')
      return { message: message || 'Connected' }
    }
    for (const [id, pair] of pairs) if (pair.expires <= Date.now()) pairs.delete(id)
    if (action === 'start') {
      if (typeof q.name !== 'string' || !q.name.trim() || q.name.length > 64)
        throw Error('Enter a Telegram Bot name.')
      const r = await http({
        profile,
        path: root + 'start',
        method: 'POST',
        body: { bot_name: q.name.trim() },
        timeout: 45000,
      })
      const id = string(r.pairing_id),
        expires = Date.parse(string(r.expires_at)),
        url = string(r.deep_link)
      if (
        !/^[a-zA-Z0-9_-]{1,256}$/.test(id) ||
        !Number.isFinite(expires) ||
        expires <= Date.now() ||
        !/^https:\/\/(?:t\.me|telegram\.me)\/[a-zA-Z0-9_]+(?:\?[^\s#\\]*)?$/.test(url) ||
        url.length > 4096
      )
        throw Error('The gateway did not return a valid Telegram setup link.')
      const ticket = randomUUID()
      pairs.set(ticket, { id, profile, expires })
      return { ticket, url, expires, message: 'Use this private link to finish setup in Telegram.' }
    }
    const pending = pairs.get(q.ticket)
    if (!pending || pending.profile !== profile || pending.applying)
      throw Error('Start a new Telegram setup for this Bot.')
    const path = root + pending.id
    if (action === 'cancel') {
      pairs.delete(q.ticket)
      await http({ profile, path, method: 'DELETE' })
      return { message: 'Setup canceled' }
    }
    if (action === 'status') {
      const r = await http({ profile, path })
      pending.ready = r.status === 'ready'
      const id = String(r.owner_user_id || '')
      return {
        ready: pending.ready,
        owner: /^[1-9]\d{0,19}$/.test(id) ? id : undefined,
        username: string(r.bot_username),
        message: pending.ready ? 'Review allowed users.' : 'Waiting for Telegram…',
      }
    }
    if (
      action !== 'apply' ||
      !pending.ready ||
      !Array.isArray(q.users) ||
      !q.users.length ||
      q.users.length > 100 ||
      q.users.some((u) => typeof u !== 'string' || !/^[1-9]\d{0,19}$/.test(u))
    )
      throw Error('Enter the numeric user IDs allowed to message the Bot.')
    pending.applying = true
    try {
      const r = await http({
        profile,
        path: path + '/apply',
        method: 'POST',
        body: { allowed_user_ids: [...new Set(q.users)], profile },
        timeout: 60000,
      })
      if (r.ok !== true) throw Error('Check whether Telegram connected before trying again.')
      pairs.delete(q.ticket)
      return {
        restart: r.needs_restart === true && r.restart_started !== true,
        message:
          r.needs_restart && !r.restart_started
            ? 'Telegram saved. Restart the gateway to connect.'
            : 'Telegram saved. Check the channel after the gateway restarts.',
      }
    } finally {
      pending.applying = false
    }
  }
}
