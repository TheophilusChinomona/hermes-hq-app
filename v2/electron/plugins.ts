import { createHash, randomUUID } from 'node:crypto'
import {
  pluginOrigin,
  commitPin,
  countsForPluginBadge,
  addOnTarget,
  type PluginManagement,
  type PluginReport,
  type UpdateItem,
} from '../src/shared/plugins'
import type {
  PluginsManageParams,
  PluginsManageResult,
  AgentPluginRow,
} from '../vendor/hermes/gateway-contract.generated'
import type { Hermes } from './gateway'
import { pluginRefusal, pluginText as title, type PluginRefusal } from './pluginRefusal'

const safeLines = (v: unknown) => (Array.isArray(v) ? v.map(title).filter(Boolean).slice(0, 70) : [])
const validSha = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{40,64}$/i.test(v)
function signature(p: AgentPluginRow) {
  return JSON.stringify([
    p.key,
    p.name,
    p.version,
    p.source,
    p.installed_sha,
    p.catalog_sha,
    p.update_target,
    p.catalog_version,
    p.update_available,
    p.pinned_sha,
    p.status,
    p.install_dir,
  ])
}
function entry(p: AgentPluginRow): UpdateItem {
  const removable = ['user', 'git', 'catalog'].includes(p.source)
  return {
    key: p.key,
    name: p.name,
    version: p.version,
    available: p.update_available ? p.catalog_version || p.update_target || 'Available' : '',
    source: p.source,
    removable,
    held: p.pinned_sha || undefined,
    updatable: removable && !!p.update_available && !p.pinned_sha,
  }
}
type Change = { key: string; name: string; match: string }
function unique(rows: AgentPluginRow[], key: string) {
  const p = rows.find((row) => row.key === key)
  if (!p || !p.name || !p.key || rows.filter((row) => row.name === p.name || row.key === key).length !== 1)
    throw Error('Review the installed plugin again.')
  return p
}
function available(rows: AgentPluginRow[]) {
  return rows.filter(
    (row) =>
      entry(row).updatable && rows.filter((p) => p.name === row.name || p.key === row.key).length === 1,
  )
}
function activation(result: PluginsManageResult) {
  return [
    ...safeLines(result.warnings),
    ...safeLines(result.known_issues),
    ...safeLines(result.missing_env).map((k) => 'Configure ' + k + ' in Vault & keys.'),
    ...safeLines(result.activation?.missing_dependencies).map((k) => 'Missing dependency · ' + k),
    ...(result.activation?.load_error ? ['The plugin did not load. Check its dependencies.'] : []),
    ...(result.cleared_memory_provider ? ['Hermes also cleared the active memory provider.'] : []),
  ]
}
const installedAlready = (error: unknown) =>
  (error as { code?: unknown })?.code === 4090 ||
  /already installed/i.test(error instanceof Error ? error.message : String(error ?? ''))
class Refused extends Error {
  constructor(readonly refusal: PluginRefusal) {
    super(refusal.reason)
  }
}
const restartLine = 'Restart the gateway to finish activating these changes.'
type Prepared = {
  owner?: string
  profile: string
  params: PluginsManageParams
  expires: number
  title: string
  match?: string
  expectedSha?: string
  source?: string
  key?: string
  batch?: Change[]
}
export type PluginOutcomes = [string, 'current' | 'computer'][]
type OutcomeFile = { read(): PluginOutcomes | undefined; save(rows: PluginOutcomes): void }
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export function pluginManager(
  hermes: Hermes,
  owner?: (profile: string) => string | undefined,
  file?: OutcomeFile,
) {
  const outcomes = new Map<string, 'current' | 'computer'>()
  let loaded = false
  function persist() {
    if (loaded)
      try {
        file?.save([...outcomes])
      } catch {
        /* keep session state */
      }
  }
  const previews = new Map<string, Prepared>()
  const locks = new Set<string>()
  return async (q: PluginManagement): Promise<PluginReport> => {
    const profile = q.profile
    const identity = owner ? owner(profile) : profile
    const checkOwner = () => {
      if (!identity || (owner && identity !== owner(profile)))
        throw Error('Reconnect and review this Bot again.')
    }
    checkOwner()
    const client = hermes.client(profile)
    if (!loaded && file)
      try {
        for (const [id, state] of file.read() ?? [])
          if (!outcomes.has(id) && (state === 'current' || state === 'computer')) outcomes.set(id, state)
        loaded = true
      } catch {
        /* retry after the keychain unlocks */
      }
    const prefix = digest(JSON.stringify([identity, profile])) + '.'
    const key = (match: string) => prefix + digest(match)
    function reconcile(rows: AgentPluginRow[]) {
      const targets = new Set(rows.filter((p) => p.update_available).map((p) => key(signature(p))))
      const size = outcomes.size
      for (const id of outcomes.keys()) if (id.startsWith(prefix) && !targets.has(id)) outcomes.delete(id)
      if (size !== outcomes.size) persist()
    }
    const outcome = (p: AgentPluginRow) => outcomes.get(key(signature(p)))
    const batchRows = (rows: AgentPluginRow[]) =>
      available(rows).filter((p) => !outcome(p) && countsForPluginBadge(p.name))
    function note(match: string, result: PluginsManageResult) {
      const computer =
        !result.ok &&
        !result.scan_blocked &&
        !result.consent_required &&
        title(result.error).includes('declares new Python dependencies')
      const previous = outcomes.get(key(match))
      if (result.ok && result.unchanged) outcomes.set(key(match), 'current')
      else if (computer) outcomes.set(key(match), 'computer')
      else if (result.ok) outcomes.delete(key(match))
      if (outcomes.size > 2000) outcomes.delete(outcomes.keys().next().value!)
      if (previous !== outcomes.get(key(match))) persist()
      return computer
    }
    const ask = async (params: PluginsManageParams) => {
      try {
        checkOwner()
        const result = await client.request<PluginsManageResult>('plugins.manage', { ...params }, 120000)
        checkOwner()
        return result
      } catch (error) {
        checkOwner()
        if (
          params.action === 'update' &&
          error instanceof Error &&
          error.message.includes('declares new Python dependencies')
        )
          return { ok: false, error: 'This plugin declares new Python dependencies.' } as PluginsManageResult
        if (params.action === 'install' && installedAlready(error))
          return { ok: false, error: 'already installed' } as PluginsManageResult
        const refusal = pluginRefusal(error)
        if (refusal) throw new Refused(refusal)
        throw Error('Hermes could not confirm this plugin request. Check the installed list before retrying.')
      }
    }
    const list = async () => {
      const r = await ask({ action: 'list' })
      if (!Array.isArray(r.plugins)) throw Error('The plugin list is unavailable.')
      return r.plugins
    }
    const blocked = (description: string, lines: string[] = []): PluginReport => ({
      title: 'Plugin unchanged',
      description,
      lines,
      outcome: 'blocked',
    })
    const done = (description: string, lines: string[] = [], restart = false): PluginReport => ({
      title: 'Plugins',
      description,
      lines,
      outcome: 'done',
      restart,
    })
    const prepare = (
      item: Omit<Prepared, 'profile' | 'expires'>,
      description: string,
      lines: string[],
    ): PluginReport => {
      const token = randomUUID()
      previews.set(token, { ...item, owner: identity, profile, expires: Date.now() + 300000 })
      return { title: item.title, description, lines, token, outcome: 'review' }
    }
    for (const [token, item] of previews)
      if (item.expires <= Date.now() || previews.size > 80) previews.delete(token)
    switch (q.action) {
      case 'inspect': {
        const catalog = q.catalog === true
        const source = pluginOrigin(q.source, catalog)
        if (!source)
          throw Error(
            catalog
              ? 'Choose a catalog name.'
              : 'Use a GitHub owner and repository, with an optional plugin subfolder.',
          )
        const options = catalog ? {} : (q.options ?? {})
        const { enable = true, force = false } = options
        const ref = options.ref ?? ''
        if (typeof enable !== 'boolean' || typeof force !== 'boolean')
          throw Error('Choose the install options again.')
        if (typeof ref !== 'string' || !commitPin(ref))
          throw Error('Must be a full 40-character commit SHA (branches and tags are not accepted).')
        const from = catalog ? { catalog_name: source } : { identifier: source, ...(ref ? { ref } : {}) }
        const result = await ask({ action: 'inspect', ...from })
        if (
          !result.ok ||
          result.insecure ||
          !result.agent ||
          !result.sha ||
          !/^[a-f0-9]{40,64}$/i.test(result.sha)
        )
          return blocked(
            result.desktop && !result.agent
              ? 'This package only provides a desktop extension.'
              : 'Hermes could not verify a Bot plugin at this source.',
            safeLines(result.warnings),
          )
        if (ref && result.sha.toLowerCase() !== ref.toLowerCase())
          return blocked('Hermes found a different commit than the one you pinned. Check the SHA.', [
            'Commit ' + result.sha,
          ])
        const facts = [source, 'Commit ' + result.sha, ...safeLines(result.warnings)]
        if (ref) facts.push('Pinned to this commit. It refuses updates until re-pinned.')
        if (force) facts.push('Replaces the installed copy, if there is one.')
        if (result.desktop) facts.push('This installs only the Bot component.')
        if (result.capabilities)
          facts.push(
            ...safeLines(result.capabilities.declared).map(
              (k) => k + ' · ' + title(result.capabilities?.descriptions?.[k]),
            ),
          )
        const params: PluginsManageParams = {
          ...from,
          action: 'install',
          enable,
          ...(force ? { force } : {}),
          inspected_sha: result.sha,
          ...(result.capabilities?.hash
            ? { capability_consent: { sha: result.sha, hash: result.capabilities.hash } }
            : {}),
        }
        return prepare(
          { params, title: 'Install ' + (title(result.agent_name) || source), source },
          (enable ? 'This installs and enables code on @' : 'This installs code, switched off, on @') +
            profile +
            '. Only continue if you trust its source.',
          facts,
        )
      }
      case 'prepare': {
        if (!['remove', 'update'].includes(q.change)) throw Error('Choose a plugin change.')
        const plugins = await list()
        const p = unique(plugins, q.key)
        if (!entry(p).removable) return blocked('Bundled plugins can be disabled in Plugin settings.')
        if (q.change === 'update' && !entry(p).updatable)
          return blocked(
            p.pinned_sha
              ? 'This version is pinned. Review the pin on the gateway first.'
              : 'Refresh the installed plugins. No update is available.',
          )
        return prepare(
          {
            title: (q.change === 'remove' ? 'Remove ' : 'Update ') + p.name,
            key: p.key,
            params: { action: q.change, name: p.name },
            match: signature(p),
          },
          'This changes the plugin and its tools on @' + profile + '.',
          [p.version, p.source, p.installed_sha, p.update_target, p.catalog_sha].map(title).filter(Boolean),
        )
      }
      case 'prepare-updates': {
        const rows = batchRows(await list())
        if (!rows.length) return blocked('No unpinned updates are available. Check the installed list again.')
        const batch = rows.map((row) => ({ key: row.key, name: row.name, match: signature(row) }))
        return prepare(
          {
            title: 'Update ' + rows.length + (rows.length === 1 ? ' plugin' : ' plugins'),
            params: { action: 'update' },
            batch,
          },
          'Apply these updates to @' +
            profile +
            ' one at a time. Changes that need more permissions will wait for your review. Completed updates stay installed if another fails.',
          rows.map((row) =>
            [row.name, row.version, '→', entry(row).available, row.catalog_sha].filter(Boolean).join(' '),
          ),
        )
      }
      case 'summary':
      case 'updates':
      case 'check': {
        const checked = q.action === 'check' ? await ask({ action: 'check' }) : undefined
        const rows = Array.isArray(checked?.plugins) ? checked.plugins : await list()
        const auto =
          q.action === 'summary' ? undefined : await ask({ action: 'auto_update' }).catch(() => undefined)
        checkOwner()
        reconcile(rows)
        const eligible = new Set(available(rows))
        const plugins = rows.map((p) => {
          const held = outcome(p)
          const requiredVersion = addOnTarget(p.name, p.version, profile === 'default')
          return {
            ...entry(p),
            updatable: eligible.has(p) && !held,
            ...(requiredVersion && held !== 'computer' ? { requiredVersion } : {}),
            ...(held === 'current' ? { available: '' } : held === 'computer' ? { needsComputer: true } : {}),
          }
        })
        const lines = (checked?.check_results || [])
          .filter((row) => row.needs_fixing || row.update_available == null)
          .map(
            (row) =>
              title(row.name) +
              ' · ' +
              (title(row.needs_fixing) || title(row.reason) || 'Update status unavailable.'),
          )
        return {
          title: 'Installed plugins',
          description: checked
            ? 'Checked for updates on @' + profile + '.'
            : 'Changes apply to @' + profile + '.',
          lines,
          outcome: 'updates',
          plugins,
          automatic: auto?.auto_apply ?? undefined,
          hours: auto?.check_hours ?? undefined,
        }
      }
      case 'automatic': {
        if (
          typeof q.before !== 'boolean' ||
          typeof q.enabled !== 'boolean' ||
          (await ask({ action: 'auto_update' })).auto_apply !== q.before
        )
          throw Error('Auto-update settings changed. Refresh before saving.')
        if (locks.has(profile)) throw Error('Wait for the current plugin change to finish.')
        locks.add(profile)
        try {
          const result = await ask({ action: 'auto_update', enable: q.enabled })
          if (result.auto_apply !== q.enabled) throw Error('Could not confirm automatic updates.')
          return done('Automatic updates ' + (q.enabled ? 'enabled.' : 'disabled.'))
        } finally {
          locks.delete(profile)
        }
      }
      case 'cancel':
        if (previews.get(q.token)?.profile === profile) previews.delete(q.token)
        return done('Cancelled.')
      case 'confirm': {
        const item = previews.get(q.token)
        if (!item || item.owner !== identity || item.profile !== profile || locks.has(profile))
          throw Error('Review this plugin again before continuing.')
        previews.delete(q.token)
        locks.add(profile)
        try {
          if (item.batch) {
            // The gateway's update_all can include an unreviewed install. Recheck and
            // apply only the named rows the owner saw. Never widen a grant in bulk.
            const rows = await list()
            if (item.batch.some((p) => signature(unique(rows, p.key)) !== p.match))
              throw Error('The list of updates changed. Review it again.')
            const lines: string[] = []
            const computer: string[] = []
            let applied = 0,
              restart = false,
              pending = 0
            for (const [index, p] of item.batch.entries()) {
              let message: string
              try {
                if (index && signature(unique(await list(), p.key)) !== p.match)
                  message = 'Skipped because the installed version or target changed.'
                else {
                  const result = await ask({ action: 'update', name: p.name })
                  if (note(p.match, result)) computer.push(p.name)
                  if (result.ok) {
                    if (!result.unchanged) applied++
                    restart ||= result.restart_required === true
                    lines.push(
                      p.name + ' · ' + (result.unchanged ? 'Already current.' : 'Updated.'),
                      ...activation(result).map((note) => p.name + ' · ' + note),
                    )
                    continue
                  }
                  message = result.consent_required
                    ? 'Review the new permissions separately.'
                    : result.scan_blocked
                      ? result.scan_verdict === 'caution'
                        ? 'Review its safety check separately.'
                        : 'Blocked by the Hermes safety check.'
                      : 'Update declined.'
                }
              } catch {
                message = 'Could not confirm the update. Refresh the installed list.'
              }
              pending++
              lines.push(p.name + ' · ' + message)
            }
            if (restart) lines.push(restartLine)
            return {
              ...done(
                'Updated ' +
                  applied +
                  ' of ' +
                  item.batch.length +
                  ' on @' +
                  profile +
                  '.' +
                  (pending ? ' ' + pending + ' need attention.' : ''),
                lines,
                restart,
              ),
              partial: pending > 0,
              ...(computer.length ? { computer } : {}),
            }
          }
          let checkedCurrent: AgentPluginRow | undefined
          if (item.match) {
            const current = unique(await list(), item.key!)
            if (
              !current ||
              signature(current) !== item.match ||
              (item.expectedSha && current.catalog_sha !== item.expectedSha)
            )
              throw Error('The plugin changed. Review it again.')
            checkedCurrent = current
          }
          const force = (label: string, description: string, lines: string[]) => ({
            ...prepare({ ...item, params: { ...item.params, force: true } }, description, lines),
            confirm: label,
          })
          let result: PluginsManageResult
          try {
            result = await ask(item.params)
          } catch (error) {
            if (!(error instanceof Refused)) throw error
            return error.refusal.elsewhere && item.params.action === 'remove' && !item.params.force
              ? force('Uninstall Anyway', error.message, [])
              : blocked(error.message)
          }
          if (item.match && item.params.action === 'update' && note(item.match, result))
            return {
              ...blocked('Hermes requires review of new Python dependencies on its computer.'),
              computer: [item.params.name!],
            }
          if (!result.ok) {
            if (item.params.action === 'install' && installedAlready(result.error))
              return blocked(
                item.params.catalog_name
                  ? item.source + ' is already installed. Open Apps & extensions to turn it on.'
                  : item.source +
                      ' is already installed. Turn on Replace If Already Installed to install it again.',
              )
            if (
              result.consent_required &&
              item.params.action === 'update' &&
              result.delta_lines?.length &&
              !item.params.accept_capabilities
            ) {
              const sha = validSha(result.sha) ? result.sha : undefined
              if (checkedCurrent?.catalog_sha && sha && checkedCurrent.catalog_sha !== sha)
                throw Error('The plugin changed. Review it again.')
              const expectedSha = checkedCurrent?.catalog_sha
                ? (sha ?? checkedCurrent.catalog_sha)
                : undefined
              const capHash =
                sha && typeof result.capabilities?.hash === 'string' && result.capabilities.hash
                  ? result.capabilities.hash
                  : undefined
              return prepare(
                {
                  ...item,
                  ...(expectedSha ? { expectedSha } : {}),
                  params: {
                    ...item.params,
                    accept_capabilities: true,
                    ...(sha ? { inspected_sha: sha } : {}),
                    ...(sha && capHash ? { capability_consent: { sha, hash: capHash } } : {}),
                  },
                },
                'This update adds permissions. Review the new access before applying.',
                safeLines(result.delta_lines),
              )
            }
            const findings = [
              ...safeLines(result.warnings),
              ...(result.scan_findings ?? [])
                .slice(0, 30)
                .map((v) => title(v.severity) + ' · ' + title(v.description)),
            ]
            if (
              result.scan_blocked &&
              result.scan_verdict === 'caution' &&
              item.params.action === 'update' &&
              !item.params.force
            )
              return force(
                'Update Anyway',
                'The Hermes safety check found something to review. Nothing was changed. Update only if you trust this plugin.',
                findings,
              )
            return blocked(
              result.scan_blocked
                ? 'Hermes blocked this plugin after its safety check.'
                : 'The gateway declined this change. Check the source, permissions and installed version.',
              findings,
            )
          }
          return done(
            result.unchanged
              ? 'Already current.'
              : item.params.action === 'remove'
                ? 'Plugin removed.'
                : item.params.action === 'install'
                  ? 'Plugin installed.'
                  : 'Plugin updated.',
            [...activation(result), ...(result.restart_required ? [restartLine] : [])],
            result.restart_required === true,
          )
        } finally {
          locks.delete(profile)
        }
      }
      default:
        throw Error('Unknown plugin operation.')
    }
  }
}
