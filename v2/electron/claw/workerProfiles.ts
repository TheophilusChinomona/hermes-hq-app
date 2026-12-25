import { record } from '../../src/shared/identity'
import { patch, type Config } from './config'
import {
  at,
  integer,
  label,
  longField,
  numberField,
  parts,
  pick,
  safe,
  text,
  textField,
  toggle,
  validKey,
  type Data,
} from './fields'
import { row, type Page } from './page'

export function repositoryKey(raw: string) {
  const path = raw
    .trim()
    .replace(/^git@([^:]+):/i, '$1/')
    .replace(/^(?:https?|ssh|git):\/\/(?:git@)?/i, '')
    .replace(/\.git$/i, '')
    .toLowerCase()
  const [host, ...rest] = path.split('/')
  if (
    !validKey(path) ||
    !host ||
    !(host.includes('.') || host === 'localhost') ||
    !/^[\w.-]+(?::\d+)?$/.test(host) ||
    rest.length < 2 ||
    rest.some((part) => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')
  )
    throw Error('Use a repository address such as github.com/owner/project without credentials.')
  return path
}
function checkDuration(value: string, days = false) {
  if (
    !/[1-9]/.test(value) ||
    !(days ? /^\d+(?:\.\d+)?(ms|s|m|h|d)$/ : /^\+?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:ns|us|ms|s|m|h))+$/).test(
      value,
    )
  )
    throw Error('Use a positive duration such as 45m or 8h.')
  return value
}
function profileEditor(p: Page, base: Config | undefined, profiles: Data, id?: string) {
  const initial = record(profiles[id ?? ''])
  const s = record(initial.settings)
  const setup = typeof s.setup === 'string' ? s.setup : ''
  const protectedSetup =
    (s.setup != null && typeof s.setup !== 'string') ||
    safe(setup, 16384) !== setup ||
    /__OPENCLAW_REDACTED__/.test(setup)
  return patch(
    p,
    base,
    id ? 'Edit worker profile' : 'New worker profile',
    (id ? 'Update ' + id : 'Add a Crabbox profile') +
      '. New workers may incur provider charges.' +
      (protectedSetup ? ' The existing setup is protected and will be preserved.' : ''),
    [
      ...(id ? [] : [textField('id', 'Profile ID')]),
      textField('provider', 'Crabbox backend', s.provider),
      textField('target', 'Operating system', s.target, true),
      textField('machine', 'Machine class', s.class),
      textField('ttl', 'Max lifetime', s.ttl || '8h'),
      textField('idle', 'Idle stop', s.idleTimeout || '45m'),
      ...(protectedSetup ? [] : [longField('setup', 'Setup command', setup, true, undefined, 16384)]),
      pick(
        'warm',
        'Warm images',
        [
          ['auto', 'Automatic'],
          ['on', 'On'],
          ['off', 'Off'],
        ],
        s.warmImage === true ? 'on' : s.warmImage === false ? 'off' : 'auto',
      ),
      numberField('ready', 'Ready workers', initial.readyWorkers, true),
      textField('suspend', 'Suspend after', initial.suspendAfter, true, 'For example, 30m or 1d'),
      toggle('desktop', 'Enable desktop', s.desktop),
    ],
    (v) => {
      const key = id ?? v.id
      if (!validKey(key) || !/^[a-z0-9][\w-]{0,63}$/i.test(key))
        throw Error(
          'Use a profile ID of up to 64 letters, numbers, dashes or underscores, starting with a letter or number.',
        )
      if (!id && Object.hasOwn(profiles, key)) throw Error('This worker profile already exists.')
      if (v.target.length > 64 || v.machine.length > 128)
        throw Error('Use a shorter operating system or machine class.')
      if (v.target && v.target !== 'linux' && v.warm === 'on') throw Error('Warm images require Linux.')
      return {
        cloudWorkers: {
          profiles: {
            [key]: {
              provider: text(initial.provider) || 'crabbox',
              install: initial.install === 'npm' ? 'npm' : 'bundle',
              readyWorkers: v.ready ? integer(v.ready) : null,
              suspendAfter: v.suspend ? checkDuration(v.suspend, true) : null,
              settings: {
                provider: v.provider,
                target: v.target || null,
                class: v.machine,
                ttl: checkDuration(v.ttl),
                idleTimeout: checkDuration(v.idle),
                ...(protectedSetup ? {} : { setup: v.setup.trim() || null }),
                warmImage: v.warm === 'auto' ? null : v.warm === 'on',
                desktop: v.desktop === 'true' ? true : null,
              },
            },
          },
        },
      }
    },
    undefined,
    true,
  )
}
export function profileSettings(
  p: Page,
  base: Config | undefined,
  logs: Data[],
  actions: (id: string) => ReturnType<Page['operation']>[],
) {
  const cloud = record(base?.value.cloudWorkers)
  const profiles = record(cloud.profiles)
  const defaults = record(cloud.projectProfiles)
  const configured = Object.keys(profiles).filter(validKey)
  const ids = new Set([...configured, ...logs.map((d) => text(d.id)).filter(validKey)])
  const editor = profileEditor(p, base, profiles)
  p.group('Worker profiles', [
    editor &&
      row('Cloud configuration', 'New workers use these settings. Charges depend on your provider.', editor),
    ...[...ids].map((id) => {
      const live = logs.find((d) => d.id === id)
      const profile = record(profiles[id])
      const isConfigured = Object.hasOwn(profiles, id)
      const orphaned = Object.keys(defaults).filter((k) => defaults[k] === id)
      const edit = isConfigured && profileEditor(p, base, profiles, id)
      return row(
        (live && label(live, 'label', 'name')) || id,
        parts(
          live && label(live, 'label', 'name') ? id : '',
          profile.provider,
          at(profile, 'settings', 'class'),
          live ? (live.readyWorkers ? live.readyWorkers + ' ready' : 'None ready') : 'Unavailable on gateway',
          !isConfigured ? 'Managed by gateway' : '',
        ),
        ...(live ? actions(id) : []),
        edit,
        isConfigured &&
          patch(
            p,
            base,
            'Delete worker profile',
            'Remove ' +
              id +
              (orphaned.length ? ' and repository defaults for ' + orphaned.join(', ') : '') +
              '.',
            [],
            () => ({
              cloudWorkers: {
                profiles: { [id]: null },
                ...(orphaned.length
                  ? { projectProfiles: Object.fromEntries(orphaned.map((k) => [k, null])) }
                  : {}),
              },
            }),
            undefined,
            true,
          ),
      )
    }),
    !ids.size && row('No worker profiles'),
  ])
  const mapping = (repository?: string) =>
    configured.length > 0 &&
    patch(
      p,
      base,
      repository ? 'Edit repository default' : 'Add repository default',
      'Choose the worker profile used by this repository.',
      [
        textField('repository', 'Repository', repository),
        pick('profile', 'Worker profile', configured, text(defaults[repository || ''])),
      ],
      (v) => {
        const key = repositoryKey(v.repository)
        if (key !== repository && Object.hasOwn(defaults, key))
          throw Error('A default already exists for this repository.')
        return {
          cloudWorkers: {
            projectProfiles: {
              [key]: v.profile,
              ...(repository && repository !== key ? { [repository]: null } : {}),
            },
          },
        }
      },
    )
  const add = mapping()
  p.group('Repository defaults', [
    add && row('Assign a worker profile', 'Use a Git URL or host/owner/project.', add),
    ...Object.entries(defaults)
      .filter(([k]) => validKey(k))
      .map(([repo, id]) =>
        row(
          repo,
          text(id),
          mapping(repo),
          patch(
            p,
            base,
            'Remove repository default',
            'Stop using ' + text(id) + ' by default for ' + repo + '.',
            [],
            () => ({ cloudWorkers: { projectProfiles: { [repo]: null } } }),
            undefined,
            true,
          ),
        ),
      ),
  ])
}
export function retention(p: Page, base?: Config) {
  const d = record(at(base?.value, 'plugins', 'entries', 'crabbox', 'config', 'warmImages'))
  return patch(
    p,
    base,
    'Image retention',
    'Change the refresh and retention period for Crabbox images.',
    [
      textField('refresh', 'Refresh after', d.refreshAfter || '24h'),
      textField('retain', 'Retain unused', d.retainUnused || '14d'),
      toggle('previous', 'Keep the previous image', d.keepPrevious === 1),
    ],
    (v) => ({
      plugins: {
        entries: {
          crabbox: {
            config: {
              warmImages: {
                refreshAfter: checkDuration(v.refresh, true),
                retainUnused: checkDuration(v.retain, true),
                keepPrevious: v.previous === 'true' ? 1 : 0,
              },
            },
          },
        },
      },
    }),
  )
}
