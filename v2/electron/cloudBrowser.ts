import { string } from '../src/shared/identity'
import type { GatewayHttp } from './gatewayHttp'
import { watchBase } from '../src/shared/watch'
export type CloudState = { keySet: boolean; all: boolean; canApplyAll: boolean; skipped: string[] }
export type CloudEdit = { before: CloudState } & (
  { kind: 'key'; key: string } | { kind: 'forget' } | { kind: 'all'; enabled: boolean }
)
export async function browserCloud(http: GatewayHttp, edit?: CloudEdit, checkViewers?: (base: string) => Promise<void>) {
  const profile = 'default',
    path = watchBase + '/cloud'
  const health = await http({ profile, path: watchBase + '/health' })
  const features = health.features as Record<string, unknown> | undefined
  if (!health.installed || health.protocol !== 3 || features?.cloud !== true)
    throw Error('Update the HQ browser plugin to configure Browser Use Cloud.')
  function parse(data: Record<string, unknown>): CloudState {
    if (data.schema !== 'hermes-hq-browser.cloud.v1' || typeof data.key_set !== 'boolean')
      throw Error('The browser plugin did not confirm cloud settings.')
    return {
      keySet: data.key_set,
      all: data.all === true,
      canApplyAll: features?.cloud_all === true,
      skipped: Array.isArray(data.skipped)
        ? data.skipped.slice(0, 50).map((s) => string(s).slice(0, 60))
        : [],
    }
  }
  const current = parse(await http({ profile, path }))
  if (!edit) return current
  if (current.all !== edit.before?.all || current.keySet !== edit.before.keySet)
    throw Error('Cloud settings changed. Refresh before saving.')
  let body: { all: boolean } | { key: string }
  if (
    edit.kind === 'key' &&
    typeof edit.key === 'string' &&
    edit.key.trim() &&
    edit.key.length <= 8192 &&
    !/[\x00-\x1f]/.test(edit.key)
  )
    body = { key: edit.key.trim() }
  else if (edit.kind === 'forget' && current.keySet && !current.all) body = { key: '' }
  else if (
    edit.kind === 'all' &&
    current.canApplyAll &&
    typeof edit.enabled === 'boolean' &&
    (!edit.enabled || current.keySet)
  )
    body = { all: edit.enabled }
  else throw Error('Check the cloud key and Bot scope.')
  if ('all' in body) await checkViewers?.(watchBase)
  const result = parse(await http({ profile, path, method: 'POST', body, timeout: 120000 }))
  if ('key' in body ? result.keySet !== !!body.key : result.all !== body.all)
    throw Error('Refresh to verify cloud settings.')
  return result
}
