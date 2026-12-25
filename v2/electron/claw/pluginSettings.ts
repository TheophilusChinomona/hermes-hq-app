import type { ClawField } from '../../src/shared/clawTools'
import { config, patch } from './config'
import { editValue } from './configEditor'
import {
  at,
  ours,
  parts,
  pathPatch,
  pretty,
  safe,
  sensitive,
  text,
  validKey,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'
import { field, parse } from './schemaForm'
import { record } from '../../src/shared/identity'

const typeOf = (value: unknown) =>
  ['boolean', 'string', 'number'].includes(typeof value) ? { type: typeof value } : undefined
const redacted = (value: unknown) => /__openclaw_redacted__|\[redacted\]/i.test(String(value))
const words = (key: string) => {
  const plain = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase()
  return plain ? plain[0].toUpperCase() + plain.slice(1) : key
}
// A plugin declares its settings under its own entry, or shares one shape for all entries.
function declared(schema: Data, path: string[]) {
  for (const name of path) {
    const next = at(schema, 'properties', name)
    schema = record(next === undefined ? schema.additionalProperties : next)
  }
  return schema
}
/** One plugin's own settings: its fields together, then the same entry as JSON. */
export function pluginSettings(id: string, name: string) {
  const path = ['plugins', 'entries', id, 'config']
  return screen(name + ' settings', async (p: Page) => {
    const base = await config(p)
    const saved = record(at(base.value, ...path))
    const answer = await p.optional('config.schema', {}, 'admin').catch(() => undefined)
    const schemas = record(declared(record(answer?.schema ?? answer), path).properties)
    const fields: ClawField[] = []
    const rest = []
    const known = new Map<string, { schema: Data; initial: string }>()
    for (const key of [...new Set([...Object.keys(schemas), ...Object.keys(saved)])].sort()) {
      if (!validKey(key)) continue
      const current = saved[key]
      const declaredAs = record(schemas[key])
      const schema = Object.keys(declaredAs).length ? declaredAs : record(typeOf(current))
      const hint = record(at(answer, 'uiHints', [...path, key].join('.')))
      const title = safe(text(hint.label) || text(schema.title) || words(key), 200)
      const help = safe(text(hint.help) || text(schema.description), 500)
      if (
        sensitive(key) ||
        hint.sensitive === true ||
        schema.writeOnly ||
        schema.sensitive === true ||
        schema.format === 'password' ||
        redacted(current) ||
        (typeof current === 'string' && safe(current, 2048) !== current)
      ) {
        rest.push(row(title, 'Protected'))
        continue
      }
      const control =
        schema.readOnly || (current != null && typeof current === 'object')
          ? undefined
          : field(schema, current, title)
      if (!control) {
        rest.push(
          row(
            title,
            parts(help, current === undefined ? '' : pretty(current).replace(/\s+/g, ' ').slice(0, 200)),
          ),
        )
        continue
      }
      const unset = control.kind === 'select' && current === undefined && schema.default === undefined
      const item: ClawField = {
        ...control,
        key,
        help,
        optional: true,
        ...(unset ? { options: [['', 'Not set'], ...(control.options ?? [])], initial: '' } : {}),
      }
      fields.push(item)
      known.set(key, { schema, initial: item.initial ?? '' })
    }
    // Only what was changed is sent. A default the form showed is never saved for the person.
    const build = (v: Values) => {
      const next: Data = {}
      for (const [key, { schema, initial }] of known) {
        if (v[key] === initial) continue
        next[key] = v[key] === '' && schema.type !== 'string' ? null : parse(schema, v[key])
      }
      if (!Object.keys(next).length) throw Error('Change a setting before saving.')
      return pathPatch(path, next)
    }
    p.group('Plugin settings', [
      row(
        name,
        parts(id, base.valid ? '' : 'Check the gateway configuration before saving.'),
        fields.length > 0 &&
          patch(p, base, 'Edit settings', 'Change the settings of ' + name + '.', fields, build),
      ),
    ])
    p.group(
      'Settings',
      fields.length || rest.length
        ? [
            ...fields.map((f) =>
              row(
                f.label,
                parts(
                  f.kind === 'toggle'
                    ? f.initial === 'true'
                      ? 'On'
                      : 'Off'
                    : (f.options?.find(([key]) => key === f.initial)?.[1] ?? f.initial) || 'Not set',
                  f.help,
                ),
              ),
            ),
            ...rest,
          ]
        : [ours(row('This plugin does not declare any configuration fields.'))],
      true,
    )
    const json = editValue(p, base, path, saved, 'raw settings')
    p.group('Raw', [
      body('Settings as JSON', pretty(saved), ...json),
      !json.length &&
        ours(
          row(
            'Protected values cannot be edited here',
            'Use the secret store or the gateway for them. The other settings can still be changed above.',
          ),
        ),
    ])
  })
}
