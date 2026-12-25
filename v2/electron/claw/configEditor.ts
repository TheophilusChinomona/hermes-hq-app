import { schemaForm, environment } from './schemaForm'
import { record } from '../../src/shared/identity'
import {
  at,
  chip,
  label,
  longField,
  pathPatch,
  pick,
  pretty,
  safe,
  sensitive,
  sentence,
  text,
  textField,
  toggle,
  validKey,
  type Data,
  type Values,
} from './fields'
import { applyConfig } from './applyConfig'
import { body, folded, row, screen, type Page } from './page'
import { configFacts, showConfigState } from './configState'
import { changedLists, config, patch, removedKeys, withRemovals, type Config } from './config'

// The gateway’s own keys, as a person would say them.
const sectionNames: Record<string, string> = {
  acp: 'Agent client protocol',
  auth: 'Sign-in',
  cloudWorkers: 'Cloud workers',
  controlUi: 'Control page',
  cron: 'Scheduled jobs',
  env: 'Environment',
  mcp: 'MCP',
  meta: 'About this file',
  ui: 'Appearance',
  tts: 'Text to speech',
}
const sectionAbout: Record<string, string> = {
  agents: 'Names, models and workspaces',
  auth: 'Accounts and sign-in order',
  bindings: 'Which agent answers where',
  browser: 'The browser agents use',
  channels: 'Messaging accounts',
  cloudWorkers: 'Machines that run work elsewhere',
  commands: 'Slash commands',
  cron: 'When jobs may run',
  desktop: 'Desktop control',
  env: 'Variables services start with',
  gateway: 'Address, access and control page',
  hooks: 'Calls from other services',
  logging: 'What is written to the logs',
  mcp: 'Servers that add tools',
  memory: 'What agents remember',
  messages: 'How messages are sent and grouped',
  meta: 'When it was last changed',
  models: 'Providers and custom models',
  plugins: 'Installed extensions',
  session: 'How conversations are kept',
  skills: 'What agents know how to do',
  talk: 'Voice conversations',
  tools: 'What agents may use',
  update: 'Release channel and automatic updates',
}
const sectionName = (key: string) =>
  sectionNames[key] ?? sentence(key.replace(/([a-z0-9])([A-Z])/g, (_, a, b) => a + ' ' + b.toLowerCase()))
export function jsonValue(raw: string): unknown {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw Error('Enter valid JSON. Check quotes, brackets and commas.')
  }
  function check(item: unknown, depth: number) {
    if (depth > 32) throw Error('This value contains too many nested levels.')
    if (typeof item === 'number' && !Number.isFinite(item)) throw Error('Enter finite numbers.')
    if (
      typeof item === 'string' &&
      (safe(item, 160000) !== item || /(__openclaw_redacted__|\[redacted\])/i.test(item))
    )
      throw Error('Use the secret store for protected values.')
    if (item && typeof item === 'object')
      for (const [key, value] of Object.entries(item)) {
        if (!validKey(key) || sensitive(key))
          throw Error('This field is protected. Use the dedicated settings page.')
        check(value, depth + 1)
      }
  }
  check(value, 0)
  return value
}
const pathOf = (input: string) => {
  const path = input.trim().split('.')
  if (path.some((k) => !validKey(k) || sensitive(k))) throw Error('Choose a public configuration path.')
  return path
}
export function editValue(p: Page, base: Config, path: string[], raw: unknown, title = path.join('.')) {
  const value = pretty(raw)
  if (
    !base.valid ||
    !base.hash ||
    path.some(sensitive) ||
    value !== JSON.stringify(raw, null, 2) ||
    value.includes('[redacted]') ||
    /__openclaw_redacted__/i.test(value)
  )
    return []
  const edited = (v: Values) => pathPatch(path, withRemovals(raw, jsonValue(v.value)))
  const change =
    typeof raw === 'boolean'
      ? patch(p, base, 'Edit ' + title, 'Change ' + title + '.', [toggle('value', 'Enabled', raw)], (v) =>
          pathPatch(path, v.value === 'true'),
        )
      : patch(
          p,
          base,
          'Edit ' + title,
          'Update ' + title + ' on this gateway.',
          [
            longField(
              'value',
              'JSON value',
              value,
              false,
              'Strings need double quotes. Delete a setting or use null to remove it.',
              128000,
            ),
          ],
          edited,
          (v) => changedLists(base.value, edited(v), false),
          false,
          (v) => removedKeys(raw, jsonValue(v.value), title),
        )
  return [
    change,
    patch(
      p,
      base,
      'Reset ' + title,
      'Remove ' + title + ' and inherit the default.',
      [],
      () => pathPatch(path, null),
      undefined,
      true,
    ),
  ]
}
function branch(path: string[]) {
  return screen(path.join('.'), async (p) => {
    const base = await config(p)
    const value = at(base.value, ...path)
    if (value === undefined) throw Error('This section changed. Refresh the configuration.')
    p.group('Settings', [
      body(path.join('.'), pretty(value), ...editValue(p, base, path, value)),
      ...Object.entries(record(value))
        .slice(0, 200)
        .map(([key, v]) => {
          if (sensitive(key)) return row(key, 'Protected')
          const deep = v && typeof v === 'object' && !Array.isArray(v)
          const nested = [...path, key]
          return row(
            key,
            deep ? Object.keys(record(v)).length + ' settings' : pretty(v).slice(0, 300),
            deep ? p.link('Open ' + key, branch(nested)) : undefined,
            ...(deep ? [] : editValue(p, base, nested, v)),
          )
        }),
    ])
  })
}
export async function configuration(p: Page) {
  const base = await config(p)
  const contents = pretty(base.value)
  const editable = base.hash && base.valid
  showConfigState(p, base, () => config(p))
  p.group('Configuration', [
    row(
      base.valid ? 'Gateway settings' : 'Check configuration',
      base.hash ? 'Every setting this gateway reads when it starts.' : 'No revision available',
      schemaForm(p),
      p.can('config.schema', 'admin') &&
        p.link(
          'View schema',
          screen('Configuration schema', async (page) => {
            const data = await page.call('config.schema', {}, 'admin')
            page.group('Schema', [body('Gateway schema', pretty(data.schema ?? data))])
          }),
        ),
      p.can('config.schema.lookup', 'admin') &&
        p.link(
          'Look up a field',
          (v) =>
            screen(v.path, async (page) => {
              const result = await page.call('config.schema.lookup', { path: v.path }, 'admin')
              page.group('Schema', [body(v.path, pretty(result))])
            }),
          [textField('path', 'Setting path')],
        ),
      patch(
        p,
        base,
        'Set a field',
        'Set a configuration field for this gateway.',
        [
          textField('path', 'Setting path', '', false, 'For example, agents.defaults.thinkingDefault'),
          longField('value', 'JSON value'),
        ],
        (v) => pathPatch(pathOf(v.path), jsonValue(v.value)),
      ),
    ),
    ...configFacts(base),
    !editable &&
      row('Editing unavailable', 'Refresh after the gateway reports a valid configuration revision.'),
  ])
  p.group(
    'Sections',
    Object.keys(base.value)
      .sort()
      .map((key) =>
        sensitive(key)
          ? row(sectionName(key), 'Protected')
          : row(sectionName(key), sectionAbout[key], p.link('Inspect ' + key, branch([key]))),
      ),
  )
  environment(p, base.value.env)
  const full = JSON.stringify(base.value, null, 2)
  const replace = !!base.hash && full === contents && !/__openclaw_redacted__|\[redacted\]/i.test(contents)
  p.group('Raw configuration', [
    folded(
      'Protected fields are hidden',
      contents,
      ...(['config.set', 'config.apply'] as const).map(
        (method) =>
          replace &&
          p.edit(
            method === 'config.apply' ? 'Save and apply' : 'Save to disk',
            method,
            [
              longField(
                'raw',
                'Configuration JSON',
                full,
                false,
                'Replace the full gateway configuration.',
                128000,
              ),
            ],
            'Replace this gateway’s entire configuration.' +
              (method === 'config.apply' ? ' This may restart OpenClaw.' : ''),
            async (v) => {
              const latest = await config(p)
              if (latest.hash !== base.hash)
                throw Error('Configuration changed. Refresh and review the current version.')
              const change = { raw: v.raw, baseHash: base.hash }
              if (method === 'config.apply')
                return applyConfig(
                  p,
                  change,
                  (now) => !!now.hash && now.hash !== base.hash,
                  'Configuration saved and applied.',
                )
              await p.call(method, change, 'admin', 35000)
              return 'Configuration saved to disk.'
            },
            {
              danger: true,
              validate: (v) => {
                const next = jsonValue(v.raw)
                if (!Object.keys(record(next)).length)
                  throw Error('Enter a configuration object with settings.')
              },
            },
          ),
      ),
    ),
  ])
}

const features = [
  [
    'Decision assistance',
    'agents.defaults.experimental.decisionAssistance',
    'Use the decision model to help with choices.',
  ],
  ['Code mode', 'tools.codeMode.enabled', 'Allow the agent to execute supported code tools.'],
  ['Tool search', 'tools.toolSearch.enabled', 'Find tools as needed.'],
  [
    'Custom plugin UI',
    'gateway.controlUi.experimental.customPlugins',
    'Allow custom plugin views on the gateway.',
  ],
  ['Host desktop control', 'desktop.host.enabled', 'Allow desktop control on the gateway host.'],
  ['Cloud worker desktop', 'cloudWorkers.desktop', 'Enable interactive desktops on cloud workers.'],
] as const
export function labState(source: Data, key: string) {
  const path = key.split('.'),
    parentPath = path.slice(0, -1),
    parent = at(source, ...parentPath)
  const code = key === 'tools.codeMode.enabled',
    search = key === 'tools.toolSearch.enabled'
  const raw = at(source, ...path)
  const value = raw ?? ((code || search) && typeof parent !== 'object' ? parent : undefined)
  const enabled =
    value === true ||
    (code && value === 'auto') ||
    ((code || search) && parent === undefined) ||
    (search && value === undefined && Object.keys(record(parent)).some((k) => k !== 'enabled'))
  const resetPath =
    search || (path.at(-1) === 'enabled' && parent !== undefined && typeof parent !== 'object')
      ? parentPath
      : path
  const reset = key !== 'desktop.host.enabled' && at(source, ...resetPath) !== undefined
  const resetDefault = search || (code && resetPath === parentPath)
  return {
    enabled,
    reset,
    patch: (on: boolean) => {
      if (reset && on === resetDefault) return pathPatch(resetPath, null)
      if (on && search) return { tools: { toolSearch: { enabled: true, mode: 'tools' } } }
      return pathPatch(path, on ? (code ? 'auto' : true) : false)
    },
    restore: () => pathPatch(resetPath, null),
  }
}
export async function labs(p: Page) {
  const base = await config(p)
  p.group(
    'Experimental features',
    features.map(([title, key, description]) => {
      const state = labState(base.value, key)
      return { ...row(
        title,
        description,
        patch(
          p,
          base,
          (state.enabled ? 'Disable ' : 'Enable ') + title,
          description,
          [],
          () => state.patch(!state.enabled),
          undefined,
          key.includes('desktop'),
        ),
        state.reset &&
          patch(p, base, 'Restore default', 'Remove the saved override for ' + title + '.', [], () =>
            state.restore(),
          ),
      ), status: chip(state.enabled ? 'on' : 'off') }
    }),
  )
  const execution = at(base.value, 'tools', 'codeMode')
  p.group('Code mode', [
    row(
      'Executor',
      label(record(execution), 'executor') || 'node',
      patch(
        p,
        base,
        'Choose executor',
        'Change how Code mode runs on the gateway.',
        [pick('executor', 'Executor', ['node', 'quickjs'], text(record(execution).executor) || 'node')],
        (v) => ({
          tools: {
            codeMode: {
              executor: v.executor === 'node' ? null : v.executor,
              ...(execution && typeof execution === 'object' ? {} : { enabled: execution ?? 'auto' }),
            },
          },
        }),
      ),
    ),
  ])
}
