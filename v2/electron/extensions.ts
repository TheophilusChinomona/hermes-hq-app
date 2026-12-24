import {mcpOptions} from './mcpOptions'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import type * as W from '../vendor/hermes/gateway-contract.generated'
import type { Ops } from '../src/shared/types'
import type { PluginOption, PluginView } from '../src/shared/agent'
import { pluginRefusal, type PluginRefusal } from './pluginRefusal'
import type { Hermes } from './gateway'

const sensitive =
  /(?:^|[._-])(?:secret|password|passphrase|token|credential|api[._-]?key|authorization|private[._-]?key)(?:$|[._-])/i
function protectedContent(value: string) {
  return /\${|\b(?:sk-|ghp_|xox[baprs]-)|:\/\/[^/\s]*@|[?&](?:key|token|code|signature)=|"(?:secret|password|token|api[_-]?key)"\s*:/i.test(
    value,
  )
}
function sensitiveKey(key: string) {
  return (
    sensitive.test(key.replace(/([a-z\d])([A-Z])/g, '$1_$2')) ||
    /^(?:cookie|bearer|clientsecret|accesskey|authToken|refreshToken|accessToken)$/i.test(key)
  )
}
function hiddenValue(value: unknown, depth = 0): boolean {
  if (depth > 45) return true
  if (typeof value === 'string') return protectedContent(value)
  if (typeof value === 'number') return !Number.isFinite(value)
  if (value && typeof value === 'object')
    return Object.entries(value).some(([k, v]) => sensitiveKey(k) || hiddenValue(v, depth + 1))
  return false
}
export function pluginView(row: W.AgentPluginRow): PluginView {
  const fields: PluginOption[] = (row.settings_schema || [])
    .filter((f) => !!f.key)
    .map((f) => {
      const data = f.value ?? f.default
      const base = {
        key: f.key,
        label: f.label || f.key,
        description: f.description || '',
        required: f.required,
        env: f.env || undefined,
      }
      if (f.type === 'secret' || sensitiveKey(f.key))
        return { ...base, type: 'secret', present: !!f.has_value }
      if (hiddenValue(data)) return { ...base, type: f.type, hidden: true }
      const value = f.type === 'json' ? JSON.stringify(data, null, 2) : data
      if (value != null && (typeof value === 'object' || protectedContent(String(value))))
        return { ...base, type: f.type, hidden: true }
      return {
        ...base,
        type: f.type,
        choices: f.choices || undefined,
        value:
          typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string'
            ? value
            : undefined,
      }
    })
  const status = row.status.toLowerCase()
  const plugin = {
    name: row.name,
    key: row.key,
    description: row.description,
    source: row.source,
    version: row.version,
    fields,
    enabled: status === 'enabled' || status === 'loaded',
    available: ['enabled', 'not enabled', 'disabled', 'loaded'].includes(status),
    tools: row.tools || [],
    updateAvailable: !!row.update_available,
  }
  return { ...plugin, revision: createHash('sha256').update(JSON.stringify(plugin)).digest('hex') }
}
function fieldValue(field: PluginOption, value: unknown): unknown {
  if (field.type === 'secret' || field.hidden) throw new Error('Use Keys & environment for credentials.')
  if (field.type === 'boolean' && typeof value === 'boolean') return value
  if (typeof value !== 'string' || value.length > 32000 || protectedContent(value))
    throw new Error('Enter a supported, nonsecret value.')
  if (!value.trim() && field.required) throw new Error('Complete all required plugin fields.')
  if (field.type === 'number' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  if (field.type === 'string' || (field.type === 'enum' && field.choices?.includes(value))) return value
  if (field.type === 'json') {
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      throw new Error('Enter valid JSON for ' + field.label + '.')
    }
    if (hiddenValue(parsed)) throw new Error('Use Keys & environment for credentials.')
    return parsed
  }
  throw new Error('Invalid value for ' + field.label + '.')
}
function checkSecret(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 16000 || /[\x00-\x1f]/.test(value))
    throw new Error('Enter a valid credential.')
  return value.trim()
}

export function extensionOperations(hermes: Hermes, tileRoot?: (profile: string) => string | undefined) {
  return {
    async pluginAction({ profile, key, change }: Ops['pluginAction'][0]): Promise<Ops['pluginAction'][1]> {
      const client = hermes.client(profile)
      const fetch = async () => {
        const list = await client.request<W.PluginsManageResult>('plugins.manage', { action: 'list' })
        const plugin = list.plugins?.find((p) => p.key === key)
        if (!plugin) throw new Error('This plugin is no longer available. Refresh the list.')
        return pluginView(plugin)
      }
      const plugin = await fetch()
      if (!change) return { plugin }
      if (change.revision !== plugin.revision)
        throw new Error('The plugin has changed since you opened it. Reopen the plugin.')
      const params: W.PluginsManageParams = { action: change.action, key }
      if (change.action === 'toggle' && typeof change.enable === 'boolean' && plugin.available) {
        params.enable = change.enable
        if (change.force === true && !change.enable) params.force = true
      } else if (change.action === 'settings') {
        const changes = Object.entries(change.values)
        if (!changes.length || changes.length > 180) throw new Error('Choose one or more plugin settings.')
        params.values = Object.fromEntries(
          changes.map(([name, value]) => {
            const field = plugin.fields.find((f) => f.key === name)
            if (!field || ['__proto__', 'prototype', 'constructor'].includes(name))
              throw new Error('Choose a declared plugin setting.')
            return [name, fieldValue(field, value)]
          }),
        )
      } else throw new Error('Unsupported plugin change.')
      let refused: PluginRefusal | undefined
      const result = await client
        .request<W.PluginsManageResult>('plugins.manage', { ...params }, 60000)
        .catch((error) => {
          refused = pluginRefusal(error)
          return null
        })
      if (refused && change.action === 'toggle') return { plugin, refused }
      if (!result?.ok)
        throw new Error('The plugin did not confirm this change. Refresh to check its current state.')
      return {
        plugin: result.plugin ? pluginView(result.plugin) : await fetch(),
        restart: !!result.restart_required,
      }
    },
    async mcpAction(q: Ops['mcpAction'][0]): Promise<Ops['mcpAction'][1]> {
      const { profile, name } = q
      const client = hermes.client(profile)
      if (typeof name !== 'string' || !/^[\w][\w.:-]{0,127}$/.test(name))
        throw new Error('Choose a valid server name.')
      if (q.action === 'add' || q.action === 'url' || q.action === 'command'||q.action === 'tiles') {
        const payload: W.McpServersAddParams = { name }
        if (q.action === 'tiles') {
          const root = tileRoot?.(profile)
          if (!root || name !== 'hq-tiles') throw Error('Choose a local Bot to enable Tile tools.')
          const { servers } = await client.request<W.McpServersStatusResult>('mcp.servers.status', {})
          if (servers.some((s) => s.name === name)) throw Error('Tile tools are already configured.')
          const script = join(__dirname, 'tile-tools.cjs').replace('app.asar/', 'app.asar.unpacked/')
          payload.config = { command: 'node', args: [script, root] }
        } else if (q.action === 'add') {
          const catalog = await client.request<W.McpCatalogResult>('mcp.catalog', {})
          if (!catalog.servers.some((s) => s.name === q.preset && !s.installed))
            throw new Error('Choose an available preset from the catalog.')
          payload.preset = q.preset
        } else if(q.action==='command'){
          if(typeof q.command!=='string'||q.confirm!==q.command||!q.command.trim()||q.command.length>1024||
              !Array.isArray(q.args)||q.args.length>100||
              [q.command,...q.args].some(v=>typeof v!=='string'||v.length>4096||/[\x00-\x1F]/.test(v)||protectedContent(v)))
            throw Error('Review the server command and arguments. Keep credentials out of launch options.')
          payload.config={command:q.command,args:q.args,...mcpOptions(q)}
        } else {
          let url: URL
          try {
            url = new URL(q.url)
          } catch {
            throw new Error('Enter a valid server URL.')
          }
          const local = url.protocol === 'http:' && ['localhost', '[::1]', '127.0.0.1'].includes(url.hostname)
          if (
            (!local && url.protocol !== 'https:') ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            protectedContent(q.url)
          )
            throw new Error('Use HTTPS or local HTTP without URL credentials, query parameters or fragments.')
          payload.config = { url: url.href, ...mcpOptions(q), ...(q.oauth ? { auth: 'oauth' } : {}) }
          if (q.token && !q.oauth) payload.bearer_token = checkSecret(q.token)
        }
        if((q.action==='url'||q.action==='command')&&q.filter){
          const {mode,names}=q.filter
          if(!['include','exclude'].includes(mode)||!Array.isArray(names)||!names.length||names.length>500||
             names.some(n=>typeof n!=='string'||!/^[-a-zA-Z0-9_.:]{1,128}$/.test(n)))throw Error('Check the tool names.')
          payload.config={...payload.config,tools:{[mode]:[...new Set(names)]}}
        }
        const result = await client
          .request<W.McpServersAddResult>('mcp.servers.add', { ...payload }, 60000)
          .catch(() => null)
        if (!result?.ok || result.name !== name)
          throw new Error('Hermes could not add this server. Refresh and check its name and settings.')
        return { message: 'Server saved. It may need setup or a new conversation.' }
      }
      const servers = await client.request<W.McpServersStatusResult>('mcp.servers.status', {})
      const server = servers.servers.find((row) => row.name === name)
      if (!server) throw new Error('Refresh the server list first.')
      if (q.action === 'test') {
        const result = await client
          .request<W.McpServersTestResult>('mcp.servers.test', { name, refresh: true }, 45000)
          .catch(() => null)
        if (!result?.ok)
          throw new Error(
            result?.oauth_needed
              ? 'Sign in to this server first.'
              : 'Could not connect to the server. Check its setup and try again.',
          )
        return {
          message: ['Connected',result.tools.length+' tools',result.resources!=null&&result.resources+' resources',result.prompts!=null&&result.prompts+' prompts'].filter(Boolean).join(' · '),
          tools: result.tools.map((t) => ({ name: t.name, description: t.description?.slice(0, 600) || '',
            hints:[t.annotations?.readOnlyHint&&'Read only',t.annotations?.destructiveHint&&'May delete data',t.annotations?.openWorldHint&&'External access',
              t.annotations?.idempotentHint&&'Repeatable',t.schema_chars!=null&&t.schema_chars+' schema characters'].filter((s):s is string=>!!s)
          })),
        }
      }
      if (server.source !== 'config') throw new Error('Manage this server in its plugin.')
      if (q.action === 'remove' && q.confirm === name) {
        const result = await client
          .request<W.McpServersRemoveResult>('mcp.servers.remove', { name })
          .catch(() => null)
        if (!result?.ok || !result.removed) throw new Error('Hermes could not confirm removal.')
        return { message: 'Server removed.' }
      }
      if (q.action === 'key') {
        const result = await client
          .request<W.McpServersSetApiKeyResult>('mcp.servers.set_api_key', {
            name,
            value: checkSecret(q.value),
          })
          .catch(() => null)
        if (!result?.ok) throw new Error('Hermes could not confirm the API key.')
        return { message: 'API key saved in Hermes.' }
      }
      throw new Error('Unsupported server action.')
    },
  }
}
