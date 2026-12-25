import { randomUUID } from 'node:crypto'
import { record, string } from '../../src/shared/identity'
import {
  at,
  chip,
  label,
  longField,
  parts,
  pathPatch,
  pick,
  pretty,
  rows,
  safe,
  text,
  textField,
  validKey,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'
import { applyPatch, listPaths, optionalConfig, patch, type Config } from './config'
import { chats, sessionOf, sessionSource } from './sessions'
import { frameLink } from './frames'

export function splitArguments(value: string) {
  const args: string[] = []
  let quote = '',
    arg = '',
    started = false,
    escaped = false
  for (const char of value) {
    if (escaped) {
      arg += char
      escaped = false
      started = true
      continue
    }
    if (char === '\\' && quote !== "'") {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) quote = ''
      else arg += char
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      started = true
      continue
    }
    if (/\s/.test(char)) {
      if (started) args.push(arg)
      started = false
      arg = ''
    } else {
      arg += char
      started = true
    }
  }
  if (escaped || quote) throw Error('Finish the quote or escape in the arguments.')
  if (started) args.push(arg)
  if (args.length > 512) throw Error('Use up to 512 arguments.')
  return args
}
const validName = (name: string) => validKey(name) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(name)
const validNewName = (name: string) => validKey(name) && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(name)
const servers = (base: Config) => record(at(base.value, 'mcp', 'servers'))
const path = (name: string, fields: Data | null) => pathPatch(['mcp', 'servers', name], fields)
const editor = (p: Page, base: Config, stdio: boolean, name = '') => {
  const existing = record(servers(base)[name])
  const editing = !!name
  const command = !!existing.command
  const target = text(stdio ? existing.command : existing.url)
  const parsed = URL.parse(target)
  const masked =
    target !== safe(target) ||
    /__openclaw_redacted__|\[redacted\]/i.test(target) ||
    !!(parsed?.username || parsed?.password || parsed?.search)
  const storedAccess = ['headers', 'env', 'oauth', 'clientCert', 'clientKey', 'authProfileId'].filter(
    (key) => existing[key] != null,
  )
  const keepArgs = stdio && command && editing && Array.isArray(existing.args)
  const dotted = name.includes('.')
  const build = (v: Values) => {
    const key = name || v.name
    if (!name ? !validNewName(key) : !validName(key))
      throw Error(
        name
          ? 'Start the server name with a letter or number. Use only letters, numbers, dots, hyphens or underscores.'
          : 'Start the server name with a letter or number. Use only letters, numbers, hyphens or underscores.',
      )
    if (!name && Object.hasOwn(servers(base), key))
      throw Error('This server already exists. Open the existing entry to change it.')
    const fields: Data = {}
    const paths: string[] = []
    const replaceArgs = () => {
      if (dotted)
        throw Error(
          'Server names containing dots cannot safely replace or clear nested lists here. Edit this server on the gateway.',
        )
      paths.push('mcp.servers.' + key + '.args')
    }
    if (stdio) {
      if (v.target) fields.command = v.target
      else if (!target) throw Error('Enter the command to launch.')
      if (keepArgs && v.mode === 'keep' && v.args) throw Error('Choose Replace to use the new arguments.')
      if (dotted && v.args) replaceArgs()
      if (!dotted && (!keepArgs || v.mode !== 'keep')) {
        const args = splitArguments(v.args || '')
        if (args.length || (editing && Array.isArray(existing.args))) {
          fields.args = args.length ? args : null
          replaceArgs()
        }
      }
      if (editing && !command) Object.assign(fields, { url: null, transport: null, auth: null })
    } else {
      if (v.target) {
        const url = URL.parse(v.target)
        if (
          !url ||
          !['https:', 'http:'].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.hash ||
          safe(v.target) !== v.target
        )
          throw Error('Enter a server URL without credentials or a fragment.')
        fields.url = v.target
      } else if (!target) throw Error('Enter the server URL.')
      fields.transport = v.transport
      if (v.auth === 'oauth') fields.auth = 'oauth'
      else if (editing && v.auth === 'none') fields.auth = null
      if (editing && command) {
        Object.assign(fields, { command: null, args: null })
        replaceArgs()
      }
    }
    const moved = editing && (command !== stdio || (!!v.target && target !== v.target))
    if (moved && storedAccess.length && v.access !== 'retain') {
      for (const key of storedAccess) fields[key] = null
      if (!Object.hasOwn(fields, 'auth')) fields.auth = null
    }
    if (moved && keepArgs && (dotted || v.mode === 'keep'))
      throw Error(
        dotted
          ? 'Server names containing dots cannot change command while keeping saved arguments here. Edit this server on the gateway.'
          : 'Choose Replace or clear when changing the command so hidden arguments stay private.',
      )
    return { value: path(key, fields), paths }
  }
  return p.edit(
    editing
      ? stdio === command
        ? 'Edit server'
        : stdio
          ? 'Switch to command'
          : 'Switch to HTTP'
      : stdio
        ? 'Add command server'
        : 'Add HTTP server',
    'config.patch',
    [
      ...(!name ? [textField('name', 'Server name')] : []),
      textField(
        'target',
        stdio ? 'Command' : 'Server URL',
        masked ? '' : target,
        !!target && masked,
        masked ? 'Leave blank to preserve the configured value.' : undefined,
      ),
      ...(storedAccess.length
        ? [
            pick(
              'access',
              'If the target changes',
              [
                ['clear', 'Clear saved access'],
                ['retain', 'Retain saved access'],
              ],
              'clear',
              'This includes headers, environment variables and sign-in settings. Only retain them for a trusted target.',
            ),
          ]
        : []),
      ...(stdio && !dotted
        ? [
            ...(keepArgs
              ? [
                  pick('mode', 'Saved arguments', [
                    ['keep', 'Keep existing'],
                    ['replace', 'Replace or clear'],
                  ]),
                ]
              : []),
            {
              ...longField(
                'args',
                'Command arguments',
                '',
                true,
                'Quote arguments containing spaces. New values stay hidden in the review.',
              ),
              private: true,
            },
          ]
        : stdio
          ? []
          : [
            pick(
              'transport',
              'Transport',
              [
                ['streamable-http', 'Streamable HTTP'],
                ['sse', 'Server-sent events'],
              ],
              text(existing.transport) || (existing.url ? 'sse' : 'streamable-http'),
            ),
            pick(
              'auth',
              'Authentication',
              [...(editing ? ['keep'] : []), 'none', 'oauth'],
              editing ? 'keep' : 'none',
            ),
          ]),
    ],
    (editing
      ? 'Change ' + name + ' on this gateway. Check the destination and saved access before continuing. '
      : 'Add a server to this gateway. ') +
      (stdio ? 'The command runs on the gateway computer. ' : 'Use a trusted endpoint for tool traffic. ') +
      'OpenClaw may restart.',
    (v) => {
      const data = build(v)
      return applyPatch(p, base, data.value, 'HQ Bot · MCP server', data.paths)
    },
    {
      sensitive: true,
      validate: (v) => {
        build(v)
      },
    },
  )
}
async function configuration(p: Page, base: Config) {
  const enabled = at(base.value, 'mcp', 'apps', 'enabled') === true
  p.group('MCP servers', [
    row(
      'Gateway connections',
      'Server changes apply to all gateway users.',
      editor(p, base, false),
      editor(p, base, true),
    ),
    { ...row(
      'MCP apps',
      'Apps that servers can open inside a conversation.',
      patch(
        p,
        base,
        enabled ? 'Disable MCP apps' : 'Enable MCP apps',
        'Change whether MCP apps can run.',
        [],
        () => ({ mcp: { apps: { enabled: !enabled } } }),
        undefined,
        true,
      ),
    ), status: chip(enabled ? 'on' : 'off') },
  ])
  p.group(
    'Configured servers',
    Object.entries(servers(base))
      .filter(([key]) => validName(key))
      .map(([name, raw]) => {
        const d = record(raw)
        const on = d.enabled !== false
        const dotted = name.includes('.')
        const host = URL.parse(text(d.url))
        const stdio = !!d.command
        const paths = dotted ? [] : ['mcp.servers.' + name, ...listPaths(d, 'mcp.servers.' + name)]
        const oauth =
          on &&
          d.auth === 'oauth' &&
          at(d, 'oauth', 'identity') !== 'per-requester' &&
          !at(d, 'oauth', 'authProfileId')
        const entry = { ...row(
          name,
          parts(
            d.transport || (stdio ? 'stdio' : 'sse'),
            host?.origin || d.command,
            d.auth,
            d.sslVerify === false ? 'TLS verification off' : d.clientCert || d.clientKey ? 'Mutual TLS' : '',
            d.toolFilter ? 'Filtered tools' : '',
            d.supportsParallelToolCalls ? 'Parallel calls' : '',
            dotted ? 'Edit nested lists and remove on the gateway' : '',
          ),
          editor(p, base, stdio, name),
          !dotted && editor(p, base, !stdio, name),
          patch(
            p,
            base,
            on ? 'Disable server' : 'Enable server',
            (on ? 'Disable ' : 'Enable ') + name + '.',
            [],
            () => path(name, { enabled: on ? false : null }),
            undefined,
            true,
          ),
          oauth && frameLink(p, 'config.get', '/settings/mcp', 'MCP sign-in for ' + name, 'Sign in'),
          !dotted &&
            patch(
              p,
              base,
              'Remove server',
              'Remove the server and all saved settings for ' + name + '.',
              [],
              () => path(name, null),
              () => paths,
              true,
            ),
        ), status: chip(on ? 'on' : 'off') }
        return d.auth === 'oauth'
          ? { ...entry, copy: { label: 'Copy login command', text: 'openclaw mcp login ' + name } }
          : entry
      }),
  )
}
function launched(sessionKey: string, viewId: string, title: string) {
  return screen(title, async (p) => {
    const method = 'mcp.app.view'
    const result = await p.call(method, { sessionKey, viewId })
    if (result.viewId && result.viewId !== viewId) throw Error('The app view changed. Launch it again.')
    const open = frameLink(p, method, result.standaloneUrl, title, 'Open app window')
    const source = string(result.html)
    p.group('MCP app', [
      row(
        title,
        'In ' + sessionKey,
        open,
        !open &&
          !!source &&
          !!p.host.html &&
          p.edit(
            'Open app window',
            method,
            [],
            'Show the app in an isolated window without network access.',
            async () => {
              await p.host.html!(source, title)
              return 'App opened.'
            },
            { grant: 'write' },
          ),
      ),
      result.toolResult !== undefined && body('Tool result', pretty(result.toolResult)),
    ])
  })
}
const grant = 'write'
function app(p: Page, sessionKey: string, serverName: string, item: Data) {
  const toolName = text(item.toolName)
  const title = label(item, 'title', 'toolName')
  const entrypointType = text(at(item, 'entrypoint', 'type')) || 'global'
  const launch = (quick: boolean) =>
    p.operation(
      quick ? 'Run quick action' : 'Launch app',
      'mcp.app.launch',
      [],
      'Run ' + toolName + ' on ' + serverName + ' in ' + sessionKey + '.',
      { sessionKey, serverName, toolName, entrypointType, ...(quick ? { quickAction: true } : {}) },
      {
        grant,
        sensitive: quick,
        done: (res) => ({
          notice: title + ' launched.',
          next:
            res.viewId && p.can('mcp.app.view') ? launched(sessionKey, text(res.viewId), title) : undefined,
        }),
      },
    )
  const file = entrypointType === 'file'
  return row(
    title,
    file ? 'Choose a file in the session workspace.' : parts(serverName, toolName, entrypointType),
    !file && launch(false),
    !file && entrypointType === 'global' && !!at(item, 'entrypoint', 'quickAction') && launch(true),
  )
}
async function discover(p: Page, sessionKey: string) {
  const results = await p.call('mcp.app.discover', { sessionKey })
  if (results.sessionKey && results.sessionKey !== sessionKey)
    throw Error('The app list is for another conversation.')
  for (const server of rows(results.servers)) {
    const serverName = text(server.serverName)
    if (!serverName) continue
    p.group(serverName, [
      row(
        'Resources',
        sessionKey,
        !!server.settings &&
          p.can('mcp.app.settings') &&
          p.link(
            'View app settings',
            screen(serverName, async (page) => {
              const settings = await page.call('mcp.app.settings', { sessionKey, serverName, action: 'read' })
              page.group('App settings', [body(serverName, pretty(settings))])
            }),
          ),
        p.can('mcp.app.mention') &&
          p.link(
            'Find resources',
            (v) =>
              screen('Resource search', async (page) => {
                const data = await page.call('mcp.app.mention', { sessionKey, serverName, query: v.query })
                const items = rows(data.resources)
                page.group(
                  serverName,
                  items.length
                    ? items.map((item) => row(label(item, 'name', 'uri'), parts(item.description, item.uri)))
                    : [row('No matching resources')],
                )
              }),
            [textField('query', 'Search resources')],
          ),
      ),
      ...rows(server.entrypoints)
        .filter((ep) => ep.toolName)
        .map((ep) => app(p, sessionKey, serverName, ep)),
    ])
  }
  p.group(
    'Available apps',
    rows(results.onboarding)
      .filter((o) => o.pluginId)
      .map((o) =>
        row(
          label(o, 'title', 'pluginId'),
          text(o.pluginId),
          p.operation(
            'Set up app',
            'mcp.app.onboard',
            [],
            'Set up ' + o.pluginId + ' for ' + sessionKey + '.',
            { sessionKey, pluginId: o.pluginId, idempotencyKey: randomUUID() },
            { grant, sensitive: true },
          ),
        ),
      ),
  )
}
const commands = [
  'openclaw mcp status --verbose',
  'openclaw mcp doctor --probe',
  'openclaw mcp login <name>',
  'openclaw mcp reload',
]
export async function mcp(p: Page) {
  const base = await optionalConfig(p)
  if (base) await p.part('Server settings', () => configuration(p, base))
  p.group(
    'MCP operator commands',
    commands.map((text) => ({ ...row(text), copy: { label: 'Copy command', text } })),
    true,
  )
  if (!p.can('mcp.app.discover')) return
  const choices = await chats(p)
  const primary = p.wire.session
  if (
    primary &&
    sessionOf(primary, p.profile) &&
    sessionSource({}, primary) !== 'cron' &&
    !choices.some(([key]) => key === primary)
  )
    choices.unshift([primary, 'Main conversation'])
  p.group('Conversation apps', [
    choices.length
      ? row(
          'Browse apps',
          'Choose a conversation to see its tools and settings.',
          p.link('Find apps', (v) => screen('Conversation apps', (page) => discover(page, v.session)), [
            pick('session', 'Conversation', choices, primary),
          ]),
        )
      : row('Open a conversation to use MCP apps'),
  ])
}
