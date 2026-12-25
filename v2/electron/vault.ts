import { createHmac, randomBytes } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import {
  type VaultQuery,
  type VaultRecord,
  vaultFields,
  requiredFields,
  websiteOrigin,
} from '../src/shared/vault'
import { noPayments, paymentsAvailable } from '../src/shared/payments'
import type { VaultItem, VaultSource } from '../vendor/hermes/gateway-contract.generated'
import { validProfile } from './connection'
type Rpc = (profile: string, method: string, body: Record<string, unknown>) => Promise<unknown>
export type VaultView = { items: VaultItem[]; sources: VaultSource[]; revision: string }
const clean = (v: unknown) => maskSecrets(string(v)).trim().slice(0, 300)
const invalid = 'Check the saved item and its website.'
const stale = 'The vault changed. Refresh and review the item again.'
const safeName = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(s)
export function itemMetadata(raw: unknown): VaultItem[] {
  if (!Array.isArray(raw)) throw Error('This Bot cannot list vault items.')
  return raw.flatMap((v) => {
    const item = record(v)
    const { id, backend, kind } = item
    if (
      !safeName(backend) ||
      !safeName(kind) ||
      typeof id !== 'string' ||
      !id ||
      id.length > 512 ||
      /[\x00-\x1f]/.test(id)
    )
      return []
    return [
      {
        id,
        backend,
        kind,
        ...(typeof item.revision === 'number' && Number.isSafeInteger(item.revision) && item.revision >= 0
          ? { revision: item.revision }
          : {}),
        label: clean(item.label) || 'Untitled',
        identifier: clean(item.identifier),
        identifier_type: clean(item.identifier_type),
        has_otp: item.has_otp === true,
        origin: websiteOrigin(item.origin),
        allowed_origins: Array.isArray(item.allowed_origins)
          ? item.allowed_origins.flatMap((value) => websiteOrigin(value) ?? [])
          : undefined,
      },
    ]
  })
}
export function sourceMetadata(raw: unknown): VaultSource[] {
  if (!Array.isArray(raw)) throw Error('This Bot cannot list password sources.')
  return raw.flatMap((v) => {
    const source = record(v)
    const { name } = source
    if (!safeName(name)) return []
    return [
      {
        name,
        display_name: clean(source.display_name) || name,
        enabled: source.enabled === true,
        needs_unlock: source.needs_unlock === true,
        unlocked: source.unlocked === true,
        installed: source.installed === true,
      },
    ]
  })
}
function checkedRecord(input: VaultRecord, before?: VaultItem) {
  const { kind, label, origin } = input
  if (kind === 'payment' && !paymentsAvailable()) throw Error(noPayments)
  if (
    !Object.hasOwn(vaultFields, kind) ||
    (before && before.kind !== kind) ||
    typeof label !== 'string' ||
    !label.trim() ||
    label.length > 120 ||
    clean(label) !== label.trim() ||
    /[\r\n]/.test(label)
  )
    throw Error(invalid)
  const url = websiteOrigin(origin)
  if (!url && (origin !== '' || kind === 'login' || before?.origin))
    throw Error('Enter a complete HTTPS website without a path or query.')
  const values = record(input.secret)
  const required = requiredFields[kind]
  const secret: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    if (
      !Object.hasOwn(vaultFields[kind], k) ||
      typeof v !== 'string' ||
      v.length > 8192 ||
      v.includes('\0') ||
      (required.includes(k) && !v.trim()) ||
      (k === 'identifier_type' && !['email', 'username', 'phone'].includes(v)) ||
      (['password', 'otp_secret', 'card_number', 'cvc'].includes(k) && v && v === label.trim())
    )
      throw Error(invalid)
    secret[k] = v
  }
  if (!before && required.some((key) => !Object.hasOwn(secret, key)))
    throw Error('Complete the required fields.')
  if (before?.kind === 'login' && before.origin !== url && !secret.password)
    throw Error('Enter the password again to authorize this login for another website.')
  if (before && before.kind !== 'login' && before.origin !== url && required.some((key) => !secret[key]))
    throw Error('Enter all required fields again to change website access.')
  return {
    label: label.trim(),
    ...(url ? { origin: url } : {}),
    ...(Object.keys(secret).length ? { secret } : {}),
  }
}
export function vaultManager(
  rpc: Rpc,
  owner: (profile: string) => string | undefined,
  changed: (profile: string) => void,
) {
  const salt = randomBytes(32)
  const writing = new Set<string>()
  return async ({ profile, edit }: VaultQuery): Promise<VaultView> => {
    const target = owner(profile)
    if (!target || !validProfile(profile) || profile === 'all') throw Error('Choose a connected Bot.')
    const check = () => {
      if (target !== owner(profile)) throw Error(stale)
    }
    const call = async (method: string, payload: Record<string, unknown> = {}) => {
      check()
      try {
        const result = record(await rpc(profile, 'vault.' + method, { ...payload, profile }))
        check()
        return result
      } catch (error) {
        if (method === 'update' && record(error).code === 5195) throw Error(stale)
        throw Error('Hermes could not confirm this vault request. Check access and refresh.')
      }
    }
    const read = async () => {
      const [sourceData, itemData] = await Promise.all([call('sources'), call('list')])
      const sources = sourceMetadata(sourceData.sources ?? [])
      const items = itemMetadata(itemData.items ?? []).filter((item) => {
        if (item.kind === 'payment' && !paymentsAvailable()) return false
        const source = sources.find((s) => s.name === item.backend)
        return !source || (source.enabled && (!source.needs_unlock || source.unlocked))
      })
      const revision = createHmac('sha256', salt)
        .update(JSON.stringify([target, items, sources]))
        .digest('hex')
      return { items, sources, revision }
    }
    if (!edit) return read()
    if (writing.has(profile)) throw Error('Wait for the previous vault change.')
    writing.add(profile)
    try {
      const { revision, items, sources } = await read()
      if (edit.revision !== revision) throw Error(stale)
      let verify: (result: VaultView) => boolean
      if ('name' in edit) {
        const name = edit.name
        const source = sources.find((s) => s.name === name)
        if (!source || name === 'local') throw Error(stale)
        const { action } = edit
        if (
          action === 'unlock' &&
          source.enabled &&
          source.installed &&
          source.needs_unlock &&
          !source.unlocked &&
          typeof edit.password === 'string' &&
          edit.password.length > 0 &&
          edit.password.length <= 8192
        ) {
          const r = await call('unlock', { name, password: edit.password })
          if (!r.unlocked || r.name !== name) throw Error('The manager is still locked.')
          verify = (next) => next.sources.some((s) => s.name === name && s.enabled && s.unlocked)
        } else if (action === 'lock' && source.needs_unlock && source.unlocked) {
          if (!(await call('lock', { name })).locked) throw Error(stale)
          verify = (next) => next.sources.some((s) => s.name === name && !s.unlocked)
        } else if (
          (action === 'enable' && source.installed && !source.enabled) ||
          (action === 'disable' && source.enabled)
        ) {
          const enabled = action === 'enable'
          const r = await call('source.set', { name, enabled })
          if (r.name !== name || r.enabled !== enabled) throw Error(stale)
          verify = (next) => next.sources.some((s) => s.name === name && s.enabled === enabled)
        } else throw Error(stale)
      } else {
        const prior =
          edit.action !== 'add' && 'id' in edit
            ? items.find((item) => item.id === edit.id && item.backend === 'local')
            : undefined
        if (edit.action !== 'add' && !prior) throw Error(stale)
        if (edit.action === 'remove') {
          if ((await call('remove', { id: edit.id })).removed !== true) throw Error(stale)
          verify = (next) => !next.items.some((i) => i.backend === 'local' && i.id === edit.id)
        } else if (edit.action === 'add' || edit.action === 'update') {
          const payload = checkedRecord(edit.record, prior)
          const answer =
            edit.action === 'add'
              ? await call('add', { ...payload, kind: edit.record.kind })
              : await call('update', {
                  ...payload,
                  id: edit.id,
                  // Use the revision bound to the reviewed metadata, never a renderer-supplied number.
                  ...(prior?.revision != null ? { expected_revision: prior.revision } : {}),
                })
          if (!answer.id || (prior && prior.id !== answer.id)) throw Error(stale)
          verify = (next) =>
            next.items.some(
              (i) =>
                i.backend === 'local' &&
                i.id === answer.id &&
                i.label === payload.label &&
                i.origin === payload.origin &&
                i.kind === edit.record.kind,
            )
        } else throw Error(invalid)
      }
      changed(profile)
      const after = await read()
      if (!verify(after)) throw Error('Refresh to check the saved item or source.')
      return after
    } finally {
      writing.delete(profile)
    }
  }
}
