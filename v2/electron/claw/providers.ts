import { randomUUID } from 'node:crypto'
import { record, string } from '../../src/shared/identity'
import {
  at,
  integer,
  label,
  lines,
  longField,
  numberField,
  ours,
  parts,
  pathPatch,
  pick,
  rows,
  secretField,
  strings,
  text,
  textField,
  toggle,
  validKey,
  type Data,
  type Values,
  chip,
  sentence,
  setupChip,
} from './fields'
import { row, screen, type Page } from './page'
import { optionalConfig, patch } from './config'
import { guidedSetup } from './modelSetup'
import { wizard } from './wizard'

function modelRef(raw: string) {
  const value = raw.trim()
  if (value && !/^[^\s/]+\/[^\s]+$/.test(value)) throw Error('Use a provider/model identifier.')
  return value
}
function modelPair(v: Values) {
  const model = modelRef(v.model)
  if (!model) return {}
  const split = model.indexOf('/')
  return { modelProvider: model.slice(0, split), modelId: model.slice(split + 1) }
}
function probe(p: Page, provider: string, profileId?: string) {
  return p.operation(
    profileId ? 'Test sign-in' : 'Test provider',
    'models.probe',
    [],
    'Send a test request to ' + (profileId || provider) + '. The provider may charge for usage.',
    { agentId: p.profile, provider, timeoutMs: 15000, ...(profileId ? { profileId } : {}) },
    {
      done: (result) =>
        [
          parts(result.status, typeof result.latencyMs === 'number' ? result.latencyMs + ' ms' : ''),
          ...rows(result.results).map((r) =>
            parts(r.label || r.profileId, r.status, r.latencyMs ? text(r.latencyMs) + ' ms' : ''),
          ),
        ]
          .filter(Boolean)
          .join('\n') || 'Test completed.',
    },
  )
}
const signIn: Record<string, string> = {
  oauth: 'Signed in',
  api_key: 'API key',
  apikey: 'API key',
  'api-key': 'API key',
  token: 'Token',
}
function account(p: Page, r: Data, caps: Data) {
  const provider = text(r.provider),
    name = text(r.displayName) || provider,
    agentId = p.profile
  const profiles = rows(r.profiles).filter((a) => text(a.profileId)),
    ids = profiles.map((a) => text(a.profileId))
  // Profiles arrive sorted by name. A saved order is separate, and leaves out sign-ins it skips.
  const current = Array.isArray(r.profileOrder) ? strings(r.profileOrder).filter((id) => ids.includes(id)) : ids
  const usage = record(r.usage)
  const order = (v: Values) => {
    const selected = lines(v.order)
    if (selected.some((id) => !ids.includes(id)) || new Set(selected).size !== selected.length)
      throw Error('List each sign-in at most once and use only the displayed IDs.')
    return { agentId, provider, ...(selected.length ? { profileIds: selected } : {}) }
  }
  p.group(name, [
    { ...row(
      name,
      parts(at(r, 'expiry', 'label'), usage.plan, usage.summary, sentence(at(r, 'apiKey', 'source'))),
      probe(p, provider),
      caps.apiKeySupported !== false &&
        p.operation(
          'Set API key',
          'models.authSetApiKey',
          [secretField('key', 'Provider API key')],
          'Save the new key for ' + name + ' on this OpenClaw gateway.',
          (v) => ({ agentId, provider, apiKey: v.key }),
          { done: 'Provider key submitted.' },
        ),
      !r.profileOrderLocked &&
        ids.length > 0 &&
        p.operation(
          'Sign-in order',
          'models.authOrderSet',
          [
            longField(
              'order',
              'Profile IDs',
              current.join('\n'),
              true,
              'One per line in priority order. Clear to use the provider default.',
            ),
          ],
          'Change the order in which ' + name + ' tries credentials for this agent.',
          order,
        ),
      ...rows(caps.loginOptions)
        .filter((o) => label(o, 'id', 'authChoice'))
        .map((option) =>
          wizard(
            p,
            'Sign in · ' + label(option, 'label', 'id', 'authChoice'),
            'models.authLogin',
            { sessionId: randomUUID(), authChoice: label(option, 'id', 'authChoice'), agentId },
            'Start a ' + name + ' sign-in on this gateway.',
          ),
        ),
    ), status: chip(r.status) },
    ...rows(usage.windows).map((w) =>
      typeof w.usedPercent === 'number' && Number.isFinite(w.usedPercent)
        ? { ...row(text(w.label) || 'Usage'), allowanceLeft: 100 - w.usedPercent }
        : row(text(w.label) || 'Usage', 'Unavailable'),
    ),
    ...profiles.map((a) =>
      ({ ...row(
        label(a, 'displayName', 'email', 'profileId'),
        parts(
          a.displayName || a.email ? a.profileId : '',
          signIn[text(a.type).toLowerCase()] ?? sentence(a.type),
          sentence(a.source),
          at(a, 'expiry', 'label'),
        ),
        probe(p, provider, text(a.profileId)),
        a.logoutSupported === true &&
          p.operation(
            'Sign out',
            'models.authLogout',
            [],
            'Remove ' + a.profileId + ' from ' + name + ' for this agent.',
            { agentId, provider, profileIds: [a.profileId] },
            { danger: true },
          ),
      ), status: chip(a.status) }),
    ),
    !profiles.length &&
      !!r.apiKey &&
      p.can('models.authLogout', 'admin') &&
      row(
        'Saved key',
        name,
        p.operation(
          'Remove API key',
          'models.authLogout',
          [],
          'Remove the API key for ' + name + ' on this gateway.',
          { agentId, provider, credentialType: 'api_key' },
          { danger: true },
        ),
      ),
  ])
}
export async function providers(p: Page) {
  guidedSetup(p)
  const agentId = p.profile
  const base = await optionalConfig(p)
  if (base) {
    const defaults = record(at(base.value, 'agents', 'defaults'))
    const primary = string(defaults.model) || text(at(defaults, 'model', 'primary'))
    const fallbacks = strings(at(defaults, 'model', 'fallbacks'))
    const fast = defaults.fastModeDefault
    p.group('Gateway defaults', [
      row(
        primary || 'Default model',
        fallbacks.length ? 'Fallbacks · ' + fallbacks.join(', ') : 'No fallback models',
        patch(
          p,
          base,
          'Edit default models',
          'Apply the model and fallback order to all agents using these defaults.',
          [
            textField(
              'primary',
              'Main model',
              primary,
              false,
              'Use provider/model, as shown in Model catalog.',
            ),
            longField(
              'fallbacks',
              'Fallback models',
              fallbacks.join('\n'),
              true,
              'One per line. Keep the preferred model first.',
            ),
            textField('utility', 'Utility model', defaults.utilityModel, true),
            textField('decision', 'Decision model', defaults.decisionModel, true),
            textField('thinking', 'Default thinking', defaults.thinkingDefault, true),
            pick(
              'fast',
              'Fast mode',
              [['inherit', 'Inherit'], 'auto', 'on', 'off'],
              typeof fast === 'boolean' ? (fast ? 'on' : 'off') : text(fast) || 'inherit',
            ),
          ],
          (v) => {
            const next = lines(v.fallbacks).map(modelRef)
            if (new Set(next).size !== next.length || next.includes(v.primary))
              throw Error('Use different main and fallback models.')
            return {
              agents: {
                defaults: {
                  model: { primary: modelRef(v.primary), fallbacks: next },
                  utilityModel: modelRef(v.utility) || null,
                  decisionModel: modelRef(v.decision) || null,
                  thinkingDefault: v.thinking || null,
                  fastModeDefault: v.fast === 'inherit' ? null : v.fast === 'auto' ? 'auto' : v.fast === 'on',
                },
              },
            }
          },
          (v) => {
            const next = lines(v.fallbacks).map(modelRef)
            return fallbacks.every((model) => next.includes(model)) ? [] : ['agents.defaults.model.fallbacks']
          },
        ),
      ),
    ])
  }
  if (p.can('models.authStatus')) {
    const data = await p.call('models.authStatus', { agentId, refresh: false })
    if (data.unavailable)
      p.group('Sign-in status', [
        row('Provider status unavailable', 'Check this gateway’s provider configuration.'),
      ])
    const listed = rows(data.providers),
      caps = rows(data.providerCapabilities)
    const ids = new Set([...listed, ...caps].map((r) => text(r.provider)).filter(Boolean))
    for (const provider of ids)
      account(
        p,
        listed.find((r) => r.provider === provider) || { provider },
        caps.find((r) => r.provider === provider) || {},
      )
  }
}

export function searchCredentialPath(raw: unknown): string[] | undefined {
  const path = text(raw).split('.')
  if (path.length < 4 || path.length > 30 || path.some((k) => !validKey(k))) return
  const allowed =
    (path[0] === 'tools' && path[1] === 'web' && path[2] === 'search') ||
    (path[0] === 'plugins' && path[1] === 'entries')
  return allowed ? path : undefined
}
const routes: Record<string, string> = {
  managed: 'Search provider',
  native: 'The model searches by itself',
  none: 'No search',
}
function searchRoute(model: Data = {}) {
  return screen('Search route', (page) => search(page, model))
}
export async function search(p: Page, model: Data = {}) {
  const scope = { agentId: p.profile, ...model }
  const result = await p.call('webSearch.status', scope)
  const providers = rows(result.providers)
  const route = record(result.route),
    managed = route.kind === 'managed' && route.testable === true
  const testProvider = text(at(result, 'testProvider', 'id'))
  const configured = text(result.provider || route.provider)
  const base = await optionalConfig(p)
  const settings = record(at(base?.value, 'tools', 'web', 'search'))
  const installed = providers.filter((item) => item.installed !== false && text(item.id))
  const options = installed.map((r): [string, string] => [text(r.id), label(r, 'label', 'id')])
  const selected = text(settings.provider)
  if (selected && !options.some(([id]) => id === selected)) options.push([selected, selected])
  p.group('Search route', [
    { ...row(
      text(route.label) || routes[text(route.kind)] || sentence(route.kind) || 'Search provider',
      parts(
        installed.length ? options.find(([id]) => id === configured)?.[1] ?? configured : configured,
        route.reason,
        at(result, 'model', 'runtimeLabel'),
      ),
      p.link('Preview another model', (v) => searchRoute(modelPair(v)), [
        textField('model', 'Model', '', true, 'Enter provider/model or leave empty for the current model.'),
      ]),
      (managed || !!testProvider) &&
        p.operation(
          'Test search',
          'webSearch.test',
          [{ ...textField('query', 'Search query'), limit: 500 }],
          'Send this query to ' +
            (managed ? 'the managed search provider' : testProvider) +
            '. Provider charges may apply.',
          (v) => ({ ...scope, query: v.query, ...(!managed ? { providerId: testProvider } : {}) }),
          {
            done: (r) => ({
              notice: r.status === 'error' ? 'Search failed. Check provider settings.' : 'Search complete.',
              next: screen('Search results', (page) => {
                page.group('Response', [
                  row(
                    text(r.provider) || 'Search',
                    parts(r.cached ? 'Cached' : 'Live', r.latencyMs ? text(r.latencyMs) + ' ms' : ''),
                  ),
                  text(r.content) ? row('Answer', text(r.content)) : undefined,
                ])
                page.group(
                  'Results',
                  [...rows(r.results), ...rows(r.citations)].map((hit) =>
                    row(label(hit, 'title', 'url'), parts(hit.snippet, hit.url)),
                  ),
                )
              }),
            }),
          },
        ),
    ), status: chip(result.enabled === false ? 'off' : 'on') },
    !!p.host.newChat &&
      ours(
        row(
          'Test in chat',
          'Open a new chat with this agent and model selected. Nothing is sent automatically.',
          p.edit(
            'Test in chat',
            'webSearch.status',
            [],
            'Open a new chat with this agent and model selected. Nothing is sent automatically.',
            async () => {
              const provider = text(model.modelProvider),
                id = text(model.modelId)
              p.host.newChat!(p.profile, provider && id ? { provider, id } : undefined)
              return ''
            },
            { grant: 'write' },
          ),
        ),
      ),
    row(
      'Web search defaults',
      parts(
        settings.maxResults ? text(settings.maxResults) + ' results' : '',
        settings.timeoutSeconds ? text(settings.timeoutSeconds) + ' seconds' : '',
      ) || 'Which service searches, how many results and how long to wait.',
      patch(
        p,
        base,
        'Edit web search',
        'Change the default search route and limits for this gateway.',
        [
          toggle('enabled', 'Enable web search', result.enabled !== false),
          pick('provider', 'Provider', [['auto', 'Automatic'], ...options], selected || 'auto'),
          numberField('max', 'Maximum results', settings.maxResults, true),
          numberField('timeout', 'Timeout in seconds', settings.timeoutSeconds, true),
          numberField('cache', 'Cache duration in minutes', settings.cacheTtlMinutes, true),
        ],
        (v) => ({
          tools: {
            web: {
              search: {
                enabled: v.enabled === 'true',
                provider: v.provider === 'auto' ? null : v.provider,
                maxResults: v.max ? integer(v.max, 1, 100) : null,
                timeoutSeconds: v.timeout ? integer(v.timeout, 1, 600) : null,
                cacheTtlMinutes: v.cache ? integer(v.cache) : null,
              },
            },
          },
        }),
      ),
    ),
  ])
  p.group(
    'Providers',
    providers.map((r) => {
      const path = searchCredentialPath(r.credentialPath)
      const name = label(r, 'label', 'id')
      return { ...row(
        name,
        parts(sentence(r.credentialSource), r.hint),
        !!path &&
          patch(
            p,
            base,
            'Set search key',
            'Save a credential for ' + name + ' at ' + path.join('.') + '.',
            [secretField('key', 'Search API key')],
            (v) => pathPatch(path, v.key),
          ),
      ), status: setupChip(r) }
    }),
  )
}
