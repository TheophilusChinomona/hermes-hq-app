import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { CommandsCatalogResult, SlashExecResult } from '../vendor/hermes/gateway-contract.generated'
import {
  offersPreapproved,
  readApprovalStatus,
  type ChatApprovalRequest,
  type ChatApprovalState,
} from '../src/shared/chatApprovals'
import { string } from '../src/shared/identity'

const unconfirmed = 'Hermes did not confirm this approval setting. Refresh and check it.'

/** Turns the one-chat "preapproved" mode on or off. It never changes the Bot's saved mode:
 * `/approvals <mode>` only ends the chat option when it names the mode the Bot already has. */
export async function chatApproval(
  client: Pick<GatewayClient, 'request'>,
  current: () => boolean,
  { sid, action }: ChatApprovalRequest,
): Promise<ChatApprovalState> {
  const off = { supported: false, on: false, skipped: 0 }
  const check = () => {
    if (!current()) throw Error('The chat changed. Open its settings again.')
  }
  const run = async (arg = '') => {
    const result = await client.request<SlashExecResult>(
      'slash.exec', { session_id: sid, command: '/approvals' + (arg ? ' ' + arg : '') }, 30000)
    check()
    return string(result.output).trim().slice(0, 20000)
  }
  if (!['status', 'on', 'off'].includes(action)) throw Error(unconfirmed)
  const catalog = await client.request<CommandsCatalogResult>('commands.catalog', { session_id: sid })
  check()
  if (!offersPreapproved(catalog)) {
    if (action === 'status') return off
    throw Error('Update Hermes to use this approval setting.')
  }
  const before = readApprovalStatus(await run())
  // No recognizable status, so there is no safe way to turn it off again.
  if (!before.mode) {
    if (action === 'status') return off
    throw Error(unconfirmed)
  }
  const state = ({ on, skipped }: { on: boolean; skipped: number }, report?: string): ChatApprovalState =>
    ({ supported: true, on, skipped, ...(report ? { report } : {}) })
  if (action === 'status' || (action === 'on') === before.on) return state(before)
  const reply = await run(action === 'on' ? 'preapproved' : before.mode)
  const after = readApprovalStatus(await run())
  if (after.on !== (action === 'on')) throw Error(reply || unconfirmed)
  const report = action === 'off' ? reply.slice(Math.max(0, reply.indexOf('Skipped while'))) : undefined
  return state(after, report)
}
