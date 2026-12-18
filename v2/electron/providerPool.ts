import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { GatewayHttp } from './gatewayHttp'
export type PoolQuery = {
  profile: string
  edit?: { provider: string } & (
    { kind: 'add'; label: string; key: string } | { kind: 'remove'; index: number; id: string }
  )
}
const path = '/api/credentials/pool'
const valid = (provider: string) =>
  typeof provider === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(provider)
async function list(http: GatewayHttp, profile: string) {
  const result = await http({ profile, path, includeDefaultProfile: true })
  if (!Array.isArray(result.providers)) throw Error('This gateway does not list provider accounts.')
  return result.providers.flatMap((value) => {
    const row = record(value),
      provider = string(row.provider)
    if (!valid(provider) || !Array.isArray(row.entries)) return []
    return row.entries.map((value) => {
      const entry = record(value)
      return {
        provider,
        id: string(entry.id),
        index: typeof entry.index === 'number' ? entry.index : 0,
        label: maskSecrets(string(entry.label)).slice(0, 120),
        status: maskSecrets(string(entry.last_status)).slice(0, 60),
        manual: entry.source === 'manual' && entry.auth_type === 'api_key',
      }
    })
  })
}
export async function providerPool(http: GatewayHttp, { profile, edit }: PoolQuery) {
  const current = await list(http, profile)
  if (!edit) return current
  const { provider } = edit
  if (!valid(provider)) throw Error('Check the provider ID.')
  const route = { profile, path, includeDefaultProfile: true }
  if (
    edit.kind === 'add' &&
    typeof edit.key === 'string' &&
    edit.key.trim() &&
    edit.key.length <= 8192 &&
    !/[\x00-\x1f]/.test(edit.key) &&
    typeof edit.label === 'string' &&
    edit.label.trim() &&
    edit.label.length <= 80 &&
    edit.label.trim() !== edit.key.trim()
  ) {
    if (current.some((e) => e.provider === provider && e.label === edit.label.trim()))
      throw Error('Choose a unique account label.')
    const result = await http({
      ...route,
      method: 'POST',
      body: { provider, api_key: edit.key.trim(), label: edit.label.trim() },
    })
    if (result.ok !== true || result.provider !== provider) throw Error('Refresh to verify the new account.')
  } else if (edit.kind === 'remove' && edit.id && Number.isSafeInteger(edit.index) && edit.index > 0) {
    if (
      !current.some((e) => e.provider === provider && e.manual && e.index === edit.index && e.id === edit.id)
    )
      throw Error('This account changed. Refresh before removing it.')
    const result = await http({ ...route, method: 'DELETE', path: path + '/' + provider + '/' + edit.index })
    if (result.ok !== true || result.provider !== provider) throw Error('Refresh to verify the removal.')
  } else throw Error('Check the account details.')
  return list(http, profile)
}

export type RotationQuery = { profile: string; provider: string; edit?: { before: string; strategy: string } }
const strategies = ['fill_first', 'round_robin', 'least_used', 'random']
export async function providerRotation(http: GatewayHttp, { profile, provider, edit }: RotationQuery) {
  if (!valid(provider)) throw Error('Check the provider ID.')
  const request = { profile, path: '/api/config', includeDefaultProfile: true }
  const read = async () =>
    string(record((await http(request)).credential_pool_strategies)[provider]) || 'fill_first'
  const current = await read()
  if (!edit) return current
  if (
    !strategies.includes(edit.strategy) ||
    edit.before !== current ||
    !(await list(http, profile)).some((e) => e.provider === provider)
  )
    throw Error('Refresh before changing credential rotation.')
  const result = await http({
    ...request,
    method: 'PUT',
    body: { config: { credential_pool_strategies: { [provider]: edit.strategy } } },
  })
  if (result.ok === false || (await read()) !== edit.strategy)
    throw Error('Hermes did not confirm the new rotation. Refresh to check it.')
  return edit.strategy
}
