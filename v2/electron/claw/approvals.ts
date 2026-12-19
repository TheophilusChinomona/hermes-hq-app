import { approvalFamilies, decisionInfo, decisionId, decisionRows, decisionMethod, prefix } from './decision'
import { isDeepStrictEqual } from 'node:util'
import { record, string } from '../../src/shared/identity'
import {
  at,
  date,
  label,
  numberField,
  integer,
  parts,
  pick,
  rows,
  text,
  textField,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'
import { patch, optionalConfig } from './config'

export function policyRules(file: Data, v: Values) {
  const defaults = { ...record(file.defaults) }
  for (const key of ['security', 'ask', 'askFallback', 'autoAllowSkills']) {
    if (v[key] === 'inherit') delete defaults[key]
    else defaults[key] = key === 'autoAllowSkills' ? v[key] === 'on' : v[key]
  }
  return { ...file, version: file.version ?? 1, defaults }
}
async function policy(p: Page, nodeId = '') {
  const get = nodeId ? 'exec.approvals.node.get' : 'exec.approvals.get'
  const set = nodeId ? 'exec.approvals.node.set' : 'exec.approvals.set'
  const target = nodeId ? { nodeId } : {}
  const data = await p.call(get, target, 'admin')
  if (nodeId && data.enabled != null && !data.file) {
    p.group('Host rules', [
      row('Managed on the host Mac', parts(data.defaultAction, rows(data.rules).length + ' rules')),
    ])
    return
  }
  const file = record(data.file),
    defaults = record(file.defaults),
    resolved = record(data.resolvedDefaults)
  const hash = text(data.hash ?? data.baseHash)
  const agent = p.profile,
    agents = record(file.agents),
    entry = record(agents[agent])
  const allowlist = Array.isArray(entry.allowlist) ? entry.allowlist : []
  const mutable = !!hash || data.exists === false
  const agentEdit = (list: unknown[]) => ({
    ...file,
    version: file.version ?? 1,
    agents: { ...agents, [agent]: { ...entry, allowlist: list } },
  })
  async function apply(next: Data) {
    const current = await p.call(get, target, 'admin')
    if (
      !mutable ||
      text(current.hash ?? current.baseHash) !== hash ||
      current.exists !== data.exists ||
      !isDeepStrictEqual(current.file, data.file)
    )
      throw Error('Approval rules changed. Refresh and review them again.')
    await p.call(set, { ...target, file: next, ...(hash ? { baseHash: hash } : {}) }, 'admin')
    return 'Approval rules updated.'
  }
  const choice = (key: string, title: string, options: string[]) =>
    pick(
      key,
      title,
      [['inherit', 'Inherit' + (resolved[key] != null ? ' · ' + text(resolved[key]) : '')], ...options],
      text(defaults[key]) || 'inherit',
    )
  const security = ['deny', 'allowlist', 'full']
  const rules = [
    choice('security', 'Access', security),
    choice('ask', 'Ask before running', ['off', 'on-miss', 'always']),
    choice('askFallback', 'When approvals are unavailable', security),
    pick(
      'autoAllowSkills',
      'Automatically allow skills',
      ['inherit', 'on', 'off'],
      defaults.autoAllowSkills == null ? 'inherit' : defaults.autoAllowSkills ? 'on' : 'off',
    ),
  ]
  p.group(nodeId ? 'Node defaults' : 'Gateway defaults', [
    row(
      'Execution policy',
      mutable
        ? parts(resolved.security, resolved.ask, resolved.askFallback)
        : 'No current revision. Refresh to edit these rules.',
      mutable &&
        p.edit(
          'Edit approval rules',
          set,
          rules,
          'Change execution defaults on ' +
            (nodeId || 'this gateway') +
            '. Full access can allow commands without confirmation.',
          (v) => apply(policyRules(file, v)),
          { sensitive: true },
        ),
    ),
    row(
      'Allowed commands · @' + agent,
      parts(allowlist.length + ' entries', entry.security, entry.ask),
      mutable &&
        p.edit(
          'Add command rule',
          set,
          [textField('pattern', 'Command pattern'), textField('argPattern', 'Argument pattern', '', true)],
          'Allow matching commands for @' + agent + ' on ' + (nodeId || 'this gateway') + '.',
          (v) =>
            apply(
              agentEdit([
                ...allowlist,
                { pattern: v.pattern, ...(v.argPattern ? { argPattern: v.argPattern } : {}) },
              ]),
            ),
          { sensitive: true },
        ),
    ),
    ...allowlist.map((raw, i) => {
      const item = record(raw)
      const command = string(raw) || label(item, 'pattern', 'id')
      return row(
        command,
        parts(item.argPattern, date(item.lastUsedAt)),
        mutable &&
          p.edit(
            'Remove rule',
            set,
            [],
            'Remove this command rule for @' + agent + ' · ' + command,
            () => apply(agentEdit(allowlist.filter((_, index) => index !== i))),
            { danger: true },
          ),
      )
    }),
    ...rows(entry.mcpTools).map((item) =>
      row(label(item, 'tool', 'name'), label(item, 'server', 'serverId')),
    ),
  ])
}
export async function approvals(p: Page) {
  await p.part('Approval rules', () => policy(p))
  const base = await optionalConfig(p)
  const nodes = rows((await p.optional('node.list'))?.nodes)
  const options = nodes
    .filter((n) => text(n.nodeId))
    .map((n): [string, string] => [text(n.nodeId), label(n, 'displayName', 'nodeId')])
  const bound = text(at(base?.value, 'tools', 'exec', 'node'))
  if (bound && !options.some(([id]) => id === bound)) options.push([bound, bound])
  p.group('Execution nodes', [
    base &&
      row(
        'Default node',
        bound || 'Automatic',
        patch(
          p,
          base,
          'Bind execution node',
          'Run commands on the selected node.',
          [pick('node', 'Execution node', [['auto', 'Automatic'], ...options], bound || 'auto')],
          (v) => ({ tools: { exec: { node: v.node === 'auto' ? null : v.node } } }),
        ),
      ),
    ...nodes
      .filter((n) => text(n.nodeId))
      .map((n) =>
        row(
          label(n, 'displayName', 'nodeId'),
          parts(n.platform, n.connected ? 'Connected' : 'Offline'),
          p.can('exec.approvals.node.get', 'admin') &&
            p.link(
              'Node rules',
              screen(label(n, 'displayName', 'nodeId'), (page) => policy(page, text(n.nodeId))),
            ),
        ),
      ),
  ])
}

function history(cursor = '') {
  return screen('Approval history', async (p) => {
    const result = await p.call('approval.history', { limit: 40, ...(cursor ? { cursor } : {}) }, 'approvals')
    const entries = rows(result.items).map((a) =>
      row(
        label(record(a.presentation), 'commandText', 'title') || label(a, 'command', 'title', 'id'),
        parts(a.kind, a.status, a.decision, a.reason, date(a.resolvedAtMs ?? a.createdAtMs)),
      ),
    )
    const next = string(result.nextCursor)
    p.group('Approval history', [
      ...entries,
      !entries.length && row('No decisions yet'),
      next && next !== cursor
        ? row('Earlier decisions', '', p.link('Show earlier decisions', history(next)))
        : undefined,
    ])
  })
}
async function approvalQueue(p: Page, onlyKind?: string) {
  const grant = 'approvals'
  for (const kind of approvalFamilies) {
    const method = prefix(kind) + '.approval.list'
    const canonical = p.can('approval.resolve', grant)
    const resolve = decisionMethod(kind, canonical)
    p.watch(...['requested', 'resolved', 'removed'].map((s) => prefix(kind) + '.approval.' + s))
    if ((onlyKind && onlyKind !== kind) || !p.can(method, grant)) continue
    await p.part('Pending ' + kind, async () => {
      const read = async () => {
        const r = await p.call(method, {}, grant)
        return decisionRows(r) ?? []
      }
      const items = await read()
      p.group(
        'Pending · ' + kind,
        items.length
          ? items.map((current) => {
              const info = decisionInfo(current, kind)
              const { id, title: summary, detail, choices } = info
              const desc = [detail, parts(info.sid, date(info.expiresAt))].filter(Boolean).join('\n')
              if (info.invalid || info.expired || !resolve || !detail)
                return body(summary, desc + '\nUnavailable or expired.')
              const actions = [
                ['deny', 'Deny'],
                ['allow-once', 'Allow once'],
                ['allow-always', 'Always allow'],
              ].map(([decision, title]) => {
                const always = decision === 'allow-always'
                if (
                  always
                    ? !canonical || !info.canGrant
                    : !choices.includes(decision === 'deny' ? 'deny' : 'once')
                )
                  return
                return p.edit(
                  title,
                  resolve,
                  always ? [numberField('days', 'Grant days', 1)] : [],
                  parts(title, summary, desc),
                  async (v) => {
                    const matches = (await read()).filter((a) => decisionId(a) === id)
                    if (
                      matches.length !== 1 ||
                      !isDeepStrictEqual(current, matches[0]) ||
                      decisionInfo(matches[0], kind).expired
                    )
                      throw Error('This request changed or expired. Refresh the approvals.')
                    const result = await p.call(
                      resolve,
                      {
                        id,
                        ...(canonical ? { kind } : {}),
                        decision,
                        ...(always ? { grantExpiresInDays: integer(v.days, 1, 365) } : {}),
                      },
                      grant,
                    )
                    const reply = record(result.approval)
                    if (
                      (result.ok !== true && result.applied !== true) ||
                      (reply.id && reply.id !== id) ||
                      (reply.kind && reply.kind !== kind)
                    )
                      throw Error('Refresh approval history to check this decision.')
                    p.wire.settled?.(id, kind)
                    return 'Decision submitted.'
                  },
                  { grant, sensitive: decision !== 'deny' },
                )
              })
              return body(summary, desc, ...actions)
            })
          : [row('Nothing awaiting approval')],
      )
    })
  }
}
export const custodianApprovals = (p: Page) => approvalQueue(p, 'system-agent')
export async function decisions(p: Page) {
  const grant = 'approvals'
  await approvalQueue(p)
  await p.part('Standing grants', async () => {
    const grants = await p.optional('exec.approval.grants.list', { limit: 100 }, grant)
    if (!grants) return
    p.group(
      'Standing grants',
      rows(grants.grants).map((g) => {
        // The gateway keeps revoked and expired grants as history.
        const revoked = !!g.revokedAtMs
        const ended = revoked || (typeof g.expiresAtMs === 'number' && g.expiresAtMs <= Date.now())
        return row(
          label(g, 'command', 'grantId'),
          parts(
            g.agentId,
            g.cwd,
            g.cronJobName,
            revoked ? 'Revoked ' + date(g.revokedAtMs) : (ended ? 'Expired ' : '') + date(g.expiresAtMs),
          ),
          !ended &&
            !!g.grantId &&
            p.operation(
              'Revoke grant',
              'exec.approval.grants.revoke',
              [],
              'Revoke the standing grant for ' + label(g, 'command', 'grantId') + '.',
              { grantId: g.grantId },
              { grant, danger: true },
            ),
        )
      }),
    )
  })
  if (p.can('approval.history', grant))
    p.group('Activity', [
      row('Approval history', 'Recent decisions and their sources.', p.link('View decisions', history())),
    ])
}
