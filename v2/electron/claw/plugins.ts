import { pluginSettings } from './pluginSettings'
import { record, string } from '../../src/shared/identity'
import { at, label, parts, pick, pretty, rows, strings, text, textField, toggle, type Data, chip, sentence } from './fields'
import { body, row, screen, type Completed, type Page } from './page'
import { config } from './config'
import { consentFor } from './consent'
import { frameLink } from './frames'
import { openLink } from './wizard'

type Target = {
  name: string
  pluginId: string
  catalogId: string
  source: string
  packageName: string
  version: string
}
const ref = (t: Target) => parts(t.name, t.pluginId, t.packageName, t.version)
const info = (t: Target) => (t.pluginId ? { pluginId: t.pluginId } : { catalogId: t.catalogId })
function install(t: Target, mode: 'install' | 'update'): Data {
  const base = { enable: true, mode }
  return t.source === 'official' || !t.packageName
    ? { ...base, source: 'official', pluginId: t.pluginId || t.catalogId }
    : { ...base, source: 'clawhub', packageName: t.packageName }
}
function inspection(p: Page, d: Data, target: Target) {
  const plugin = record(d.plugin)
  const id = text(plugin.id)
  if (id && target.pluginId && id !== target.pluginId)
    throw Error('The plugin identity changed. Inspect it again.')
  const declared = record(d.declared)
  const categories = [
    ['tools', 'Tools'],
    ['channels', 'Channels'],
    ['providers', 'Model providers'],
    ['skills', 'Skills'],
    ['mcpServers', 'MCP servers'],
  ]
  const unavailable = strings(at(d, 'components', 'unavailable', 'capabilities'))
  const override =
    at(d, 'grants', 'llm', 'allowModelOverride') === true ||
    at(d, 'grants', 'subagent', 'allowModelOverride') === true
  p.group('Permission review', [
    row(
      label(plugin, 'name', 'id') || target.name,
      parts(
        plugin.version,
        plugin.description,
        at(d, 'trust', 'disposition'),
        strings(at(d, 'trust', 'reasons')).join(', '),
      ),
    ),
    ...categories.map(
      ([key, title]) => strings(declared[key]).length > 0 && row(title, strings(declared[key]).join(', ')),
    ),
    !!unavailable.length && row('Unavailable capabilities', unavailable.join(', ')),
    !!d.grants && row('Model overrides', override ? 'Allowed' : 'Not allowed'),
    ...rows(d.credentials).map((c) =>
      row(text(c.label) || strings(c.path).join('.'), parts(c.status, strings(c.envVars).join(', '))),
    ),
    ...rows(d.mcpAuth).map((auth) => row(text(auth.serverName), text(auth.state))),
  ])
}
async function change(
  p: Page,
  t: Target,
  method: 'plugins.install' | 'plugins.setEnabled',
  params: Data,
  depth = 0,
): Promise<Completed> {
  const list = await p.optional('plugins.list')
  if (list?.mutationAllowed === false) throw Error('Plugin changes are disabled on this gateway.')
  if (
    method === 'plugins.setEnabled' &&
    list &&
    !rows(list.plugins ?? list.items).some(
      (item) => item.id === t.pluginId && item.installed === true && item.enabled !== params.enabled,
    )
  )
    throw Error('The plugin changed. Refresh before applying this action.')
  try {
    const result = await p.call(method, params, 'admin', method === 'plugins.install' ? 120000 : 45000)
    return {
      notice: parts(t.name + ' updated.', result.restartRequired ? 'Restart the gateway to finish.' : ''),
      next: depth ? 'back' : undefined,
    }
  } catch (error) {
    const challenge = consentFor(error)
    if (!challenge || depth >= 2) throw error
    if (challenge.pluginId && t.pluginId && challenge.pluginId !== t.pluginId)
      throw Error('The requested plugin does not match the permission review.')
    const policy = challenge.kind === 'policy'
    if ((policy && params.acknowledgeInstallPolicyWarning) || (!policy && params.acknowledgeCapabilities))
      throw Error('The gateway requested another permission review. Reopen the plugin.')
    const target = { ...t, pluginId: t.pluginId || challenge.pluginId }
    const title = policy
      ? 'Installation policy'
      : challenge.wider
        ? 'Expanded permissions'
        : 'Plugin permissions'
    const until = Date.now() + 120000
    return {
      notice: 'Review the gateway’s request.',
      replace: depth > 0,
      next: screen(title, async (page) => {
        const details = await page.optional('plugins.inspect', info(target))
        if (!details && !policy)
          throw Error('OpenClaw could not show the capabilities. Inspect this plugin on the gateway.')
        if (details) {
          if (!policy && details.reviewToken && details.reviewToken !== challenge.token)
            throw Error('The capability list changed. Inspect the plugin again.')
          inspection(page, details, target)
        }
        const reason = policy
          ? 'The gateway raised an installation policy warning. Continue only if you trust the source.'
          : challenge.wider
            ? 'The plugin requests more access than it currently has.'
            : 'The plugin requires approval for the listed capabilities.'
        const next = {
          ...params,
          ...(policy
            ? { acknowledgeInstallPolicyWarning: true }
            : { acknowledgeCapabilities: { reviewToken: challenge.token } }),
        }
        page.group(title, [
          row(
            ref(target),
            reason,
            page.edit(
              policy ? 'Accept policy warning' : 'Approve capabilities',
              method,
              [],
              reason + ' ' + ref(target),
              async () => {
                if (Date.now() > until) throw Error('The permission review expired. Start the action again.')
                return change(page, target, method, next, depth + 1)
              },
              {
                danger: true,
                summarize: () => (details?.declared ? [['Capabilities', pretty(details.declared)]] : []),
              },
            ),
          ),
        ])
      }),
    }
  }
}
function installer(p: Page, t: Target, mode: 'install' | 'update') {
  const verb = mode === 'install' ? 'Install' : 'Update'
  const params = install(t, mode)
  return p.edit(
    verb + ' plugin',
    'plugins.install',
    [],
    verb + ' and enable ' + ref(t) + ' from ' + params.source + '. This lets the plugin run on the gateway.',
    () => change(p, t, 'plugins.install', params),
    { danger: true },
  )
}
function installedReaders(p: Page, pluginId: string, detail: Data, item: Data) {
  if (p.can('plugins.skills.read'))
    p.group('Bundled skills', [...new Set([...strings(at(detail,'declared','skills')), ...strings(item.skills),
      ...strings(detail.skills)])].map(skillName => row(skillName, '', p.link('Read skill', screen(skillName, async page => {
      const result = await page.call('plugins.skills.read', {source:'installed',pluginId,skillName})
      if (result.pluginId && result.pluginId !== pluginId) throw Error('Refresh the plugin list.')
      const files = rows(result.files)
      page.group('Skill files', files.length ? files.map(f=>({
        ...body(text(f.path),string(f.content) || text(f.status) || 'Unavailable'),
        markdown:/\.md$/i.test(text(f.path)),
      }))
        : [row('No files available.')])
    })))))
  if (!p.can('plugins.credentials.inspect','admin') || !p.can('config.get','admin')) return
  p.group('Credential sources', rows(detail.credentials).map(c=>{
    const path = strings(c.path)
    if (!path.length || !Array.isArray(c.path) || path.length !== c.path.length) return false
    return row(text(c.label) || path.join('.'), text(c.status), p.link('Inspect source', screen('Credential source',async page=>{
      const base = await config(page)
      if (!base.hash || !base.valid) throw Error('Refresh the gateway configuration.')
      const result = await page.call('plugins.credentials.inspect',{pluginId,path,baseHash:base.hash,reveal:false},'admin')
      const credential = record(result.credential)
      page.group('Source',[row(text(credential.kind) || 'Unknown', text(credential.envVar || at(credential,'ref','id')))])
    })))
  }))
}
async function inspect(p: Page, t: Target, installed?: Data) {
  await p.part('Plugin inspection', async () => {
    const detail = await p.optional('plugins.inspect', info(t))
    if (detail) inspection(p, detail, t)
    if (installed) installedReaders(p,t.pluginId,detail ?? {},installed)
  })
}
export function installedPlugin(id: string, title: string) {
  return screen(title, async (p) => {
    const result = await p.call('plugins.list')
    const item = rows(result.plugins ?? result.items).find((item) => item.id === id)
    const browseCatalog = p.can('plugins.catalog.browse')
    if (!item || (!browseCatalog && item.installed === false))
      throw Error('The plugin is no longer installed. Refresh the list.')
    const t: Target = {
      pluginId: id,
      catalogId: text(item.catalogId) || id,
      name: label(item, 'name', 'id'),
      version: text(item.version),
      source: text(at(item, 'install', 'source')) || text(item.origin),
      packageName: text(item.clawhubPackage ?? at(item, 'install', 'packageName')),
    }
    const installed = item.installed === true
    const write = result.mutationAllowed !== false
    const enabled = !!item.enabled
    const toggleTitle = enabled ? 'Disable plugin' : 'Enable plugin'
    const installId = text(at(item, 'install', 'pluginId')) || id
    p.group('Plugin', [
      row(
        t.name,
        parts(
          item.version,
          item.origin,
          item.state,
          at(item, 'runtime', 'state'),
          item.description,
          item.error ?? at(item, 'runtime', 'error'),
        ),
        write &&
          installed &&
          p.edit(
            toggleTitle,
            'plugins.setEnabled',
            [],
            toggleTitle + ' · ' + ref(t),
            () => change(p, t, 'plugins.setEnabled', { pluginId: id, enabled: !enabled }),
            { danger: true },
          ),
        write &&
          (installed ? item.origin !== 'bundled' : browseCatalog) &&
          installer(p, { ...t, pluginId: installId }, installed ? 'update' : 'install'),
        installed &&
          p.can('config.get', 'admin') &&
          p.link('Settings', pluginSettings(id, t.name)),
        write &&
          installed &&
          p.operation(
            'Reload plugin',
            'plugins.reload',
            [],
            'Reload ' + t.name + ' and restart its services.',
            { plugins: [{ pluginId: id }] },
            { sensitive: true, timeout: 45000 },
          ),
        write &&
          installed &&
          !!item.removable &&
          p.operation(
            'Uninstall plugin',
            'plugins.uninstall',
            [toggle('keep', 'Keep installed files')],
            'Uninstall ' + ref(t) + ' from this gateway.',
            (v) => ({ pluginId: id, ...(v.keep === 'true' ? { keepFiles: true } : {}) }),
            { danger: true, timeout: 60000, done: () => ({ notice: 'Plugin removed.', next: 'back' }) },
          ),
      ),
    ])
    await inspect(p, t, installed ? item : undefined)
  })
}
function detail(item: Data) {
  const id = text(item.id)
  const cat = record(item.catalog),
    local = record(item.local)
  const t: Target = {
    catalogId: id,
    name: text(cat.name) || id,
    version: text(cat.latestVersion),
    pluginId: text(at(local, 'install', 'pluginId') ?? local.pluginId),
    packageName: text(at(local, 'install', 'packageName') ?? cat.packageName),
    source: text(at(local, 'install', 'source')),
  }
  return screen(t.name, async (p) => {
    const method = 'plugins.catalog.get'
    const data = await p.optional(method, { id })
    const details = record(data?.detail ?? data)
    const list = await p.optional('plugins.list')
    const present =
      rows(list?.plugins ?? list?.items).some((d) => d.installed && (d.catalogId === id || d.id === t.pluginId)) ||
      local.installed
    const allow = list?.mutationAllowed !== false && !present && local.action !== 'unavailable'
    const author = text(details.author ?? cat.author)
    const trust = parts(
      cat.official ? 'Official' : '',
      at(details, 'verification', 'tier') ?? cat.verificationTier,
      at(details, 'security', 'verdict') ?? at(details, 'security', 'status'),
    )
    p.group('Plugin catalog', [
      row(
        t.name,
        parts(
          t.version,
          author,
          trust,
          cat.summary,
          present ? 'Installed' : local.action === 'unavailable' ? 'Unavailable on this gateway' : '',
        ),
        allow && installer(p, t, 'install'),
        openLink(p, text(at(details, 'security', 'auditUrl')), method, 'write', 'Security audit'),
        openLink(
          p,
          text(details.repositoryUrl ?? at(details, 'verification', 'sourceRepo')),
          method,
          'write',
          'Repository',
        ),
        openLink(p, text(details.documentationUrl), method, 'write', 'Documentation'),
      ),
      !!details.skills && body('Skills', pretty(details.skills)),
      !!details.mcpServers && body('MCP servers', pretty(details.mcpServers)),
      !!details.readme && body('Readme', string(details.readme)),
    ])
    await inspect(p, t)
  })
}
function browse(options: Data, cursor?: string) {
  return screen('Plugin catalog', async (p) => {
    const res = await p.call('plugins.catalog.browse', {
      pageSize: 40,
      ...options,
      ...(cursor ? { cursor } : {}),
    })
    const items = rows(res.items).filter((item) => item.id)
    const next = text(res.nextCursor)
    p.group('Catalog', [
      !!res.remoteError && row('Catalog service', text(res.remoteError)),
      !items.length && row('No matching plugins'),
      ...items.map((item) => {
        const cat = record(item.catalog)
        const title = text(cat.name) || text(item.id)
        return row(
          title,
          parts(
            cat.official ? 'Official' : '',
            cat.author,
            cat.latestVersion,
            at(item, 'local', 'installed') ? 'Installed' : '',
            cat.summary,
          ),
          p.link('Inspect ' + title, detail(item)),
        )
      }),
      !!next &&
        next !== cursor &&
        row(
          'More results',
          '',
          p.link('Next page', () => browse(options, next)),
        ),
    ])
  })
}
export async function pluginManager(p: Page) {
  const list = await p.optional('plugins.list')
  const browseCatalog = p.can('plugins.catalog.browse')
  const categories: [string, string][] = []
  if (browseCatalog)
    await p.part('Plugin categories', async () => {
      const d = await p.optional('plugins.catalog.categories')
      for (const item of rows(d?.categories))
        if (text(item.slug)) categories.push([text(item.slug), label(item, 'label', 'slug')])
    })
  const refresh = list?.mutationAllowed !== false &&
    p.operation('Refresh inventory', 'plugins.refresh', [], 'Refresh the gateway plugin inventory.', {}, { timeout: 45000 })
  if (browseCatalog || refresh || list?.mutationAllowed === false) p.group('Plugins', [
    row(
      browseCatalog ? 'Plugin catalog' : 'Gateway plugins',
      list?.mutationAllowed === false
        ? 'Changes are disabled by the gateway.'
        : browseCatalog
          ? 'Browse available extensions and inspect their permissions.'
          : 'Extensions installed on this gateway.',
      browseCatalog &&
        p.link(
          'Browse catalog',
          (v) =>
            browse({
              intent: v.intent,
              ...(v.query ? { query: v.query } : {}),
              ...(v.category && v.category !== '-' ? { category: v.category } : {}),
            }),
          [
            textField('query', 'Search plugins', '', true),
            pick('intent', 'Collection', ['all', 'featured', 'trending', 'official', 'bundled']),
            ...(categories.length
              ? [pick('category', 'Category', [['-', 'All categories'], ...categories])]
              : []),
          ],
        ),
      refresh,
    ),
  ])
  p.group(
    'On this gateway',
    // Some gateways mix suggestions into the inventory. Legacy inventory
    // entries have no installed flag, so only exclude an explicit false.
    rows(list?.plugins ?? list?.items)
      .filter((item) => item.id && (browseCatalog || item.installed !== false))
      .map((item) => {
        const name = label(item, 'name', 'id')
        const state = text(item.state).toLowerCase()
        return { ...row(
          name,
          parts(sentence(item.origin), item.version, item.description),
          p.link('Manage ' + name, installedPlugin(text(item.id), name)),
        ), status: chip(!item.enabled ? 'off' : /error|fail|degraded/.test(state) ? state : 'on') }
      }),
  )
  await p.part('Plugin pages', async () => {
    const method = 'plugins.uiDescriptors'
    const ui = await p.optional(method)
    if (!ui) return
    const urls = record(ui.pluginSurfaceUrls)
    p.group(
      'Plugin pages',
      [...rows(ui.controlUiTabs), ...rows(ui.descriptors)].map((item) => {
        const title = label(item, 'label', 'title', 'id')
        const address = item.url ?? item.path ?? urls[text(item.surface) || 'tab']
        const action = frameLink(p, method, address, title)
        return row(
          title,
          parts(item.pluginId, item.description, !action ? 'Unavailable in this window' : ''),
          action,
        )
      }),
    )
  })
}
