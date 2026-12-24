import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { SessionControlArgs, SessionControlResult, SessionControlSnapshot } from '../vendor/hermes/gateway-contract.generated'
import { goalEditArgs } from '../src/shared/goalState'
import { record, string } from '../src/shared/identity'
import { invalidParams } from './commandFiles'

export async function editGoal(
  client: Pick<GatewayClient, 'request'>, sid: string, goal: SessionControlSnapshot['goal'], value: unknown,
) {
  const text = string(value).trim()
  if (!text || text.length > 8000 || !goal) throw Error('Write a goal first.')
  const [first, older] = goalEditArgs(text, goal)
  const send = (args: SessionControlArgs) =>
    client.request<SessionControlResult>('session.control', { session_id: sid, action: 'goal.edit', args })
  const result = await send(first).catch((error) => {
    // A gateway that reads the guard reports a replaced goal with a detail. Never retry that.
    if (!older || !invalidParams(error) || record(record(error).data).detail) throw error
    return send(older)
  })
  return { control: result.control, output: string(result.dispatch.output || result.dispatch.notice) }
}
