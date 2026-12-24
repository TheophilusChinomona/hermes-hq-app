import { createHash } from 'node:crypto'
import { record } from '../src/shared/identity'
import { isVerb, ruleVerb, sameRule, validRule, type SafetyRequest, type SafetySettings, type SafetyView, type ToolRule } from '../src/shared/toolRules'
import { validProfile } from './connection'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

export type SafetyOps = { safetyRules: [SafetyRequest, SafetyView] }
type Row = Record<string, unknown>
const stale = 'These settings changed. Review them before trying again.'
const paths = {
  proactive: ['cron', 'proactive'],
  sharedAlways: ['approvals', 'shared_chat_always'],
  privateUsage: ['privacy', 'private_account_usage'],
  recall: ['group_sessions', 'recall_scope'],
} as const
const at = (row: Row, [group, key]: readonly [string, string]) => record(row[group])[key]
const has = (row: Row, [group, key]: readonly [string, string]) => Object.hasOwn(record(row[group]), key)
const mapping = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)

/** Rules Hermes enforces before a tool runs, and the related sharing choices for one Bot. */
export function safetyRules(http: GatewayHttp, owner: (profile: string) => string | undefined) {
  const editing = new Set<string>()
  return async (q: SafetyRequest): Promise<SafetyView> => {
    const { profile } = q
    const target = owner(profile)
    if (!target || !validProfile(profile) || profile.toLowerCase() === 'all') throw Error('Choose a Bot.')
    const check = () => { if (owner(profile) !== target) throw Error(stale) }
    const send = (path: string, body?: unknown) => {
      check()
      return http({ profile, path, includeDefaultProfile: true, ...(body ? { method: 'PUT' as const, body } : {}) })
    }
    const read = async (): Promise<SafetyView> => {
      // An older gateway would save a rule and never enforce it. Its defaults show what it knows.
      const [config, defaults] = await Promise.all([send('/api/config'), send('/api/config/defaults').catch((error) => {
        if (error instanceof GatewayHttpError && [404, 405].includes(error.status)) return {} as Row
        throw error
      })])
      check()
      const settings: SafetySettings = {}
      for (const name of ['proactive', 'sharedAlways', 'privateUsage'] as const) {
        const value = at(config, paths[name]) ?? at(defaults, paths[name])
        if (has(defaults, paths[name]) && typeof value === 'boolean') settings[name] = value
      }
      // Hermes leaves this one out of its defaults, where missing means shared.
      if (has(config, paths.recall) || has(defaults, paths.sharedAlways))
        settings.recall = String(at(config, paths.recall) ?? '').trim().toLowerCase() === 'sender' ? 'sender' : 'shared'
      const supported = has(defaults, ['approvals', 'tools'])
      const tools = at(config, ['approvals', 'tools'])
      const unreadable = supported && tools != null && !mapping(tools)
      const rules: ToolRule[] | undefined = !supported ? undefined : Object.entries(mapping(tools) ? tools : {}).map(([key, value]) => {
        const verb = ruleVerb(value)
        const problem = !validRule(key) ? 'rule' as const : verb ? undefined : 'verb' as const
        return { key, ...(verb ? { verb } : {}), ...(problem ? { problem } : {}) }
      })
      const revision = createHash('sha256').update(JSON.stringify([target, profile, supported, tools ?? null, settings])).digest('hex')
      return { revision, settings, ...(rules ? { rules } : {}), ...(unreadable ? { unreadable } : {}) }
    }
    if (q.action === 'read') return read()
    if (q.action !== 'rule' && q.action !== 'setting') throw Error(stale)
    if (editing.has(profile)) throw Error('Wait for the previous change.')
    editing.add(profile)
    try {
      const before = await read()
      if (before.revision !== q.revision) throw Error(stale)
      let config: Row
      if (q.action === 'rule') {
        if (!before.rules || before.unreadable) throw Error('This gateway cannot save tool rules.')
        if (typeof q.key !== 'string' || q.key.length > 600 || !validRule(q.key) || !isVerb(q.verb)) throw Error('Check the rule before saving.')
        const known = before.rules.some((rule) => rule.key === q.key)
        if (q.add ? before.rules.some((rule) => sameRule(rule.key, q.key)) : !known)
          throw Error(q.add ? 'This rule already exists. Change it in the list.' : stale)
        // Hermes merges this over the file, so only the one rule changes.
        config = { approvals: { tools: { [q.key]: q.verb } } }
      } else {
        if (!Object.hasOwn(paths, q.name) || before.settings[q.name] === undefined ||
            (q.name === 'recall' ? q.value !== 'shared' && q.value !== 'sender' : typeof q.value !== 'boolean'))
          throw Error('This gateway does not offer that setting.')
        const [group, key] = paths[q.name]
        config = { [group]: { [key]: q.value } }
      }
      const reply = await send('/api/config', { config })
      const after = await read()
      const saved = q.action === 'rule' ? after.rules?.find((rule) => rule.key === q.key)?.verb === q.verb : after.settings[q.name] === q.value
      if (reply.ok !== true || !saved) throw Error('Hermes did not confirm this change. Reload and check it.')
      return after
    } finally {
      editing.delete(profile)
    }
  }
}
