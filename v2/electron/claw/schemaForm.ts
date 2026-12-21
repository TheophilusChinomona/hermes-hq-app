import { record } from '../../src/shared/identity'
import { config, patch } from './config'
import { at, numberField, parts, pathPatch, pick, safe, sensitive, strings, text, textField, toggle, validKey, type Data } from './fields'
import { row, screen, type Page, type Screen } from './page'

function field(schema: Data, current: unknown, title: string) {
  const options = strings(schema.enum)
  const initial = current ?? schema.default
  if (options.length && options.length === (schema.enum as unknown[]).length)
    return pick('value',title,options,text(initial))
  if (schema.type === 'boolean') return toggle('value', title, initial)
  if (schema.type === 'integer' || schema.type === 'number') return numberField('value', title, initial)
  if (schema.type === 'string') return textField('value', title, initial)
}

function parse(schema: Data, value: string) {
  if (schema.type === 'boolean') return value === 'true'
  if (schema.type === 'number' || schema.type === 'integer') {
    const n = Number(value)
    if (!Number.isFinite(n) || (schema.type === 'integer' && !Number.isSafeInteger(n)) ||
        (typeof schema.minimum === 'number' && n < schema.minimum) ||
        (typeof schema.maximum === 'number' && n > schema.maximum))
      throw Error('Enter a number within the allowed range.')
    return n
  }
  if (safe(value) !== value || /__openclaw_redacted__|\[redacted\]/i.test(value) ||
      (typeof schema.minLength === 'number' && value.length < schema.minLength) ||
      (typeof schema.maxLength === 'number' && value.length > schema.maxLength))
    throw Error('Check the length and use the secret store for protected values.')
  return value
}

function form(path: string[]): Screen {
  return screen(path.join('.') || 'Settings form', async p => {
    const base = await config(p)
    const data = await p.call('config.schema',{},'admin')
    let schema = record(data.schema ?? data)
    for (const name of path) schema = record(at(schema,'properties',name))
    const entries = Object.entries(record(schema.properties))
    if (path.length) {
      const info = await p.optional('config.schema.lookup',{path:path.join('.')},'admin').catch(()=>undefined)
      const impact = text(info?.reloadKind)
      if (impact) p.group('Reload impact',[row(impact === 'restart' ? 'Restart required' : impact === 'hot' ? 'Hot reload' : impact)])
    }
    p.group('Settings', entries.length ? entries.map(([key,raw])=>{
      const schema = record(raw)
      const nested = [...path,key], name = nested.join('.')
      const hint = record(at(data,'uiHints',name))
      const title = text(hint.label) || text(schema.title) || key
      const help = text(hint.help) || text(schema.description)
      if (!validKey(key) || key.includes('.') || sensitive(key) || hint.sensitive === true || schema.writeOnly ||
          schema.format === 'password' || schema.sensitive === true) return row(title,'Protected')
      if (schema.properties) return row(title,help,p.link('Open ' + key,form(nested)))
      const current = at(base.value,...nested)
      if (current != null && (typeof current === 'object' || safe(current) !== String(current) ||
          /__openclaw_redacted__|\[redacted\]/i.test(String(current)))) return row(title,'Use the configuration section.')
      const control = field(schema,current,title)
      if (!control || schema.readOnly) return row(title, parts(help, 'Use the configuration section.'))
      return row(title,parts(help,current === undefined ? 'Inherited' : text(current),
        schema.minimum !== undefined ? 'Minimum ' + schema.minimum : '',
        schema.maximum !== undefined ? 'Maximum ' + schema.maximum : ''),
        patch(p,base,'Change ' + key,'Change ' + name + '.', [control],
          v=>pathPatch(nested,parse(schema,v.value))),
        current !== undefined && patch(p,base,'Reset ' + key,'Restore the default for ' + name + '.',[],
          ()=>pathPatch(nested,null),undefined,true))
    }) : [row('No declared settings in this section.')])
  })
}

export function schemaForm(p: Page) {
  return p.can('config.schema','admin') && p.link('Settings form',form([]))
}

export function environment(p: Page, env: unknown) {
  const entries = Object.entries({...record(env), ...record(at(env,'vars'))})
    .filter(([key,value])=>/^[a-z][a-z0-9_]*$/i.test(key) && typeof value === 'string')
  p.group('Environment',entries.map(([key,value])=>{
    const visible = !sensitive(key) && !/key|auth|cert|pass|private|signing|jwt|webhook/i.test(key) &&
      safe(value) === value && !/redacted|^[*•]+$/i.test(String(value))
    return row(key,visible ? 'Value hidden' : 'Protected',
      visible && !!p.host.reveal && p.edit('Show ' + key,'config.get',[],
        'Show this environment value privately on this Mac.',async()=>{
          const current = (await config(p)).value.env
          if ((at(current,'vars',key) ?? at(current,key)) !== value) throw Error('The value changed. Refresh first.')
          await p.host.reveal!(key,String(value))
          return 'Environment value hidden.'
        },{sensitive:true}))
  }))
}
