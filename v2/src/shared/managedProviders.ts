import type { ModelOptionProvider } from '../../vendor/hermes/gateway-contract.generated'
import type { Endpoint } from '../../electron/customEndpoints'
import type { EnvironmentField } from './agent'
import { alias, hiddenKeys, hideModels, menuKey, menuModels, providerKey } from './providerMenus'
import { record } from './identity'
import { providerGroups } from './providerPresets'
import type { AdvancedPreferences } from './sync'

type Account = {
  id: string
  name: string
  connected: boolean
  inherited: boolean
  canDisconnect: boolean
  version: string
}
type PoolKey = { provider: string; id: string; index: number; manual: boolean }
/** One row for each provider this Bot can use, whichever way it was set up. */
export type ManagedProvider = {
  id: string
  name: string
  endpoint?: Endpoint
  keys: string[]
  pool: PoolKey[]
  account?: Account
}
type Sources = {
  catalog: ModelOptionProvider[]
  endpoints: Endpoint[]
  fields: EnvironmentField[]
  pool: PoolKey[]
  accounts: Account[]
}

export function managedProviders(
  { catalog, endpoints, fields, pool, accounts }: Sources,
  prefs: AdvancedPreferences,
) {
  const rows = new Map<string, ManagedProvider>()
  const at = (id: string, name: string) => {
    const key = providerKey(id)
    const row = rows.get(key) ?? { id: key, name: name || id, keys: [], pool: [] }
    rows.set(key, row)
    return row
  }
  const listed = new Set(catalog.map((row) => providerKey(row.slug)))
  for (const endpoint of endpoints) {
    const bare = providerKey(endpoint.id).replace(/^custom:/, '')
    // Hermes names one custom:<id>, or by its bare id on some versions.
    at(
      !listed.has('custom:' + bare) && listed.has(bare) ? bare : 'custom:' + bare,
      endpoint.name,
    ).endpoint ??= endpoint
  }
  for (const { name, provider, slug, keys } of providerGroups(fields)) {
    // Every variable set for it goes with it, a saved address included.
    const set = keys
      .filter((field) => field.present && !field.channel && !field.managed)
      .map((field) => field.key)
    const own = provider ?? catalog.find((row) => keys.some((field) => field.key === row.key_env))?.slug
    if (set.length) at(own ?? slug, name).keys.push(...set)
  }
  for (const account of accounts) {
    if (!account.connected) continue
    const known = listed.has(providerKey(account.id))
      ? account.id
      : (catalog.find((row) => row.name.toLowerCase() === account.name.toLowerCase())?.slug ?? account.id)
    at(known, account.name).account ??= account
  }
  for (const row of catalog) if (row.authenticated !== false && row.models?.length) at(row.slug, row.name)
  for (const entry of pool) at(entry.provider, '').pool.push(entry)
  const name = (row: ManagedProvider) =>
    alias(prefs, row.id) || catalog.find((item) => providerKey(item.slug) === row.id)?.name || row.name
  return [...rows.values()]
    .map((row) => ({ ...row, name: name(row) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}
export const providerOff = (prefs: AdvancedPreferences, id: string) => hiddenKeys(prefs).has(menuKey(id, '*'))
export const turnProviders = (prefs: AdvancedPreferences, ids: string[], off: boolean) =>
  ids.reduce((next, id) => hideModels(next, id, ['*'], off), prefs)

export type Removal = { endpoint?: Endpoint; keys: string[]; pool: PoolKey[]; account?: Account }
/** What Remove takes away, or nothing when Hermes set the provider up by itself. */
export function removal(row: ManagedProvider): Removal | undefined {
  if (row.endpoint)
    return ['providers', 'custom_providers'].includes(row.endpoint.source)
      ? { endpoint: row.endpoint, keys: [], pool: [] }
      : undefined
  const pool = row.pool.filter((entry) => entry.manual)
  const account = row.account?.canDisconnect ? row.account : undefined
  return row.keys.length || pool.length || account ? { keys: row.keys, pool, account } : undefined
}
/** The counts the one confirmation names. */
export function removalCounts(rows: ManagedProvider[]) {
  const taken = rows.map(removal)
  return {
    providers: taken.filter(Boolean).length,
    kept: taken.filter((item) => !item).length,
    keys: taken.reduce((sum, item) => sum + (item ? item.keys.length + item.pool.length : 0), 0),
    accounts: taken.filter((item) => item?.account).length,
    endpoints: taken.filter((item) => item?.endpoint).length,
  }
}
/** A provider that is gone loses the names and choices kept for it, so adding it again starts fresh. */
export function forgetProvider(prefs: AdvancedPreferences, id: string): AdvancedPreferences {
  const key = providerKey(id)
  const drop = (value: unknown, gone: (name: string) => boolean) =>
    Object.fromEntries(Object.entries(record(value)).filter(([name]) => !gone(name)))
  return {
    ...prefs,
    providers: drop(prefs.providers, (name) => name === key),
    extra: drop(prefs.extra, (name) => name === key),
    models: drop(prefs.models, (name) => name.startsWith(key + '::')),
    hidden: [...hiddenKeys(prefs)].filter((name) => !name.startsWith(key + '::')),
  }
}
/** "12 models", or how many of them are shown. */
export function shownModels(
  row: ManagedProvider,
  catalog: ModelOptionProvider[],
  prefs: AdvancedPreferences,
) {
  const listed = catalog.find((item) => providerKey(item.slug) === row.id)
  const all = listed ? menuModels(prefs, listed) : []
  const hidden = hiddenKeys(prefs)
  return { shown: all.filter((id) => !hidden.has(menuKey(row.id, id))).length, all: all.length }
}
