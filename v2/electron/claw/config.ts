import { record, string } from '../../src/shared/identity'
import type { ClawField } from '../../src/shared/clawTools'
import { text, type Data, type Values } from './fields'
import type { Page } from './page'

export type Config = { value: Data; hash: string; valid: boolean }
export async function config(p: Page): Promise<Config> {
  const data = await p.call('config.get', {}, 'admin')
  return {
    value: record(data.sourceConfig ?? data.resolved ?? data.config),
    hash: text(data.hash),
    valid: data.valid !== false,
  }
}
export async function optionalConfig(p: Page) {
  if (!p.can('config.get', 'admin')) return
  try {
    return await config(p)
  } catch {
    return
  }
}
export async function applyPatch(
  p: Page,
  base: Config,
  values: Data,
  note: string,
  replacePaths: string[] = [],
) {
  if (!base.hash || !base.valid) throw Error('Check the gateway configuration and refresh before saving.')
  if (replacePaths.length > 256) throw Error('Make fewer list edits at once.')
  const current = await config(p)
  if (!current.valid || base.hash !== current.hash)
    throw Error('The gateway configuration changed. Refresh and review the latest settings.')
  const raw = JSON.stringify(values)
  if (raw.length > 1024 * 1024 || !Object.keys(values).length)
    throw Error('Choose a smaller configuration change.')
  const result = await p.call(
    'config.patch',
    { raw, baseHash: base.hash, note, ...(replacePaths.length ? { replacePaths } : {}) },
    'admin',
    35000,
  )
  if (result.valid === false) throw Error('The gateway rejected this configuration.')
  if (string(result.hash) && result.hash === base.hash) return 'No configuration change was needed.'
  return 'OpenClaw accepted the configuration. A gateway restart may interrupt active sessions.'
}
export function patch(
  p: Page,
  base: Config | undefined,
  label: string,
  reason: string,
  fields: ClawField[],
  build: (v: Values) => Data,
  paths?: (v: Values) => string[],
  danger = false,
) {
  if (!base?.valid || !base.hash) return
  return p.edit(
    label,
    'config.patch',
    fields,
    reason + ' A gateway restart may interrupt active sessions.',
    (v) => applyPatch(p, base, build(v), 'HQ Bot · ' + label, paths?.(v)),
    {
      validate: (v) => {
        build(v)
      },
      danger,
    },
  )
}
