import { isDeepStrictEqual } from 'node:util'
import { string } from '../../src/shared/identity'
import { date, lines, longField, parts, pick, rows, sensitiveEnv, text, textField, type Values, type Data } from './fields'
import { row, screen, type Page } from './page'

const hidden = /^(?:[*•]{3,}|__openclaw_redacted__|<redacted>|\[redacted\]|redacted|changeme)$/i
export function secretBody(input: Values) {
  const name = input.name.trim().toUpperCase()
  const { kind, value } = input
  if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(name))
    throw Error('Use a name beginning with a letter and only letters, numbers or underscores.')
  if (!['secret', 'env'].includes(kind) || (kind === 'env' && sensitiveEnv(name)))
    throw Error('Use protected storage for this entry.')
  if (Buffer.byteLength(value) > 65536 || (kind === 'secret' && (!value.trim() || hidden.test(value.trim()))))
    throw Error('Enter the real value, up to 65,536 bytes.')
  const allowedHosts = [...new Set(lines(input.hosts || '').map((s) => s.toLowerCase()))]
  if (allowedHosts.length > 128 || allowedHosts.some((host) => host.length > 253 || /[\s/@?#:]/.test(host)))
    throw Error('List up to 128 hostnames without paths or ports.')
  if (kind === 'env' && allowedHosts.length) throw Error('Host restrictions apply only to protected entries.')
  return { name, kind, value, ...(allowedHosts.length ? { allowedHosts } : {}) }
}
export function parseDotEnv(source: string, uppercase = false) {
  const entries = new Map<string, string>()
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const text = line.trim()
    if (!text || text.startsWith('#')) continue
    const match = /^(?:export\s+)?([a-z][a-z0-9_]*)\s*=\s*(.*)$/i.exec(text)
    if (!match) throw Error('Check the name and value on line ' + (index + 1) + '.')
    const name = uppercase ? match[1].toUpperCase() : match[1]
    if (name.length > 128)
      throw Error('Use a name beginning with a letter and only letters, numbers or underscores.')
    if (entries.has(name)) throw Error(name + ' occurs more than once. Keep the intended value.')
    let value = match[2]
    if (/^['"]/.test(value)) {
      if (value.length === 1 || value.at(-1) !== value[0])
        throw Error('Close the quotes on line ' + (index + 1) + '.')
      const escaped = value[0] === '"'
      value = value.slice(1, -1)
      if (escaped)
        value = value.replace(/\\([nrt"\\])/g, (_, k: string) =>
          k === 'n' ? '\n' : k === 'r' ? '\r' : k === 't' ? '\t' : k,
        )
    } else value = value.replace(/\s+#.*$/, '').trim()
    if (Buffer.byteLength(value) > 65536) throw Error('Enter the real value, up to 65,536 bytes.')
    entries.set(name, value)
  }
  if (!entries.size || entries.size > 100) throw Error('Review between 1 and 100 entries at a time.')
  return [...entries].map(([name, value]) => ({ name, value }))
}
export function parseEnvironment(source: string) {
  return parseDotEnv(source, true).map(({ name, value }) =>
    secretBody({ name, value, kind: sensitiveEnv(name) ? 'secret' : 'env' }),
  )
}
const load = async (p: Page) => rows((await p.call('secrets.store.list', {}, 'admin')).entries)
const maskedField = {
  ...longField(
    'value',
    'New value',
    '',
    false,
    'Stored on the gateway. Existing values remain hidden.',
    65536,
  ),
  private: true,
}
const hosts = longField(
  'hosts',
  'Allowed hosts',
  '',
  true,
  'One hostname per line for protected entries. Empty allows all destinations.',
)
async function ensureCurrent(p: Page, entries: Data[], names: string[]) {
  const subset = (items: Data[]) => names.map((name) => items.find((item) => item.name === name))
  if (!isDeepStrictEqual(subset(entries), subset(await load(p))))
    throw Error('These entries changed. Refresh the store before saving.')
}
function editor(p: Page, existing: Data[], entry?: Data) {
  const name = text(entry?.name)
  const restricted = Array.isArray(entry?.allowedHosts) && entry.allowedHosts.length > 0
  // The store keeps the old hosts when the list is left out. An empty list clears them.
  const build = (v: Values) => {
    const body = secretBody({ ...v, name: name || v.name })
    return restricted && body.kind === 'secret' && !body.allowedHosts ? { ...body, allowedHosts: [] } : body
  }
  return p.edit(
    entry ? 'Replace value' : 'Add entry',
    'secrets.store.set',
    [
      ...(!entry ? [textField('name', 'Variable name')] : []),
      pick(
        'kind',
        'Storage',
        [
          ['secret', 'Protected secret'],
          ['env', 'Plain environment variable'],
        ],
        text(entry?.kind) || 'secret',
      ),
      maskedField,
      { ...hosts, initial: Array.isArray(entry?.allowedHosts) ? entry.allowedHosts.join('\n') : '' },
    ],
    entry
      ? 'Replace ' + name + ' on this gateway.'
      : 'Save a new value on this gateway. Plain entries can be read by its tools.',
    async (v) => {
      const body = build(v)
      await ensureCurrent(p, existing, [body.name])
      await p.call('secrets.store.set', body, 'admin')
      return body.name + ' saved.'
    },
    {
      validate: (v) => {
        const body = build(v)
        if (!entry && existing.some((e) => e.name === body.name))
          throw Error('This name is already in use. Choose Replace value for that entry.')
      },
    },
  )
}
async function importEntries(
  p: Page,
  source: ReturnType<typeof parseEnvironment>,
  before: Data[],
  offset = 0,
) {
  const rest = source.slice(offset)
  await ensureCurrent(
    p,
    before,
    rest.map((item) => item.name),
  )
  for (const [i, item] of rest.entries()) {
    try {
      await p.call('secrets.store.set', item, 'admin')
    } catch {
      const done = i + offset
      return {
        notice:
          done + ' of ' + source.length + ' saved. Check ' + item.name + ' on the gateway before retrying.',
        next: screen('Remaining entries', (page) => {
          page.group('Unconfirmed entries', [
            row(
              item.name,
              'The gateway did not confirm this save.',
              page.edit(
                'Retry remaining entries',
                'secrets.store.set',
                [],
                'Save only the remaining entries · ' +
                  rest
                    .slice(i)
                    .map((e) => e.name)
                    .join(', '),
                () => importEntries(page, source, before, done),
                { sensitive: true },
              ),
            ),
            ...rest.slice(i + 1).map((r) => row(r.name, r.kind)),
          ])
        }),
      }
    }
  }
  return { notice: source.length + ' entries saved.', next: offset ? ('back' as const) : undefined }
}
export async function secrets(p: Page) {
  const entries = await load(p)
  const build = (v: Values) => {
    const items = parseEnvironment(v.value)
    if (items.some((item) => entries.some((entry) => entry.name === item.name)))
      throw Error(
        'Import new names only. Replace existing entries individually to preserve their host rules.',
      )
    return items
  }
  p.group('Gateway secrets', [
    row(
      'Secret store',
      'This Mac displays names and host rules. Values stay on the gateway.',
      editor(p, entries),
      p.edit(
        'Import environment file',
        'secrets.store.set',
        [
          {
            ...maskedField,
            label: 'Paste .env text',
            help: 'One NAME=value per line. Sensitive names use protected storage.',
            limit: 256000,
          },
        ],
        'Save the listed values to this gateway. Plain environment variables are readable by its tools.',
        (v) => importEntries(p, build(v), entries),
        {
          summarize: (v) =>
            build(v).map((item) => [
              item.name,
              item.kind === 'env' ? 'Plain environment variable' : 'Protected',
            ]),
        },
      ),
      p.operation(
        'Reload secrets',
        'secrets.reload',
        [],
        'Reload credentials for active gateway services.',
        {},
        { sensitive: true },
      ),
    ),
  ])
  p.group(
    'Stored entries',
    entries.map((entry) => {
      const name = text(entry.name)
      const guard = () => ensureCurrent(p, entries, [name])
      return row(
        name,
        parts(
          entry.kind === 'env' ? 'Environment variable' : 'Protected',
          Array.isArray(entry.allowedHosts) ? entry.allowedHosts.join(', ') : '',
          date(entry.updatedAtMs),
          entry.updatedBy,
        ),
        editor(p, entries, entry),
        entry.kind === 'env' && !!p.host.reveal && !sensitiveEnv(name) &&
          typeof entry.value === 'string' && !hidden.test(entry.value) &&
          p.edit('Show value','secrets.store.list',[],'Show ' + name + ' privately on this device.',async()=>{
            await guard()
            await p.host.reveal!(name,string(entry.value))
            return 'Environment value hidden.'
          },{sensitive:true,approval:'reveal'}),
        entry.kind === 'env' &&
          typeof entry.value === 'string' &&
          !hidden.test(entry.value) &&
          p.edit(
            'Protect entry',
            'secrets.store.set',
            [hosts],
            'Move ' + name + ' into protected storage.',
            async (v) => {
              await guard()
              await p.call(
                'secrets.store.set',
                secretBody({ ...v, name, kind: 'secret', value: string(entry.value) }),
                'admin',
              )
              return name + ' protected.'
            },
            { sensitive: true },
          ),
        p.edit(
          'Delete entry',
          'secrets.store.delete',
          [],
          'Delete ' + name + ' from the gateway. Services using it may stop working.',
          async () => {
            await guard()
            await p.call('secrets.store.delete', { name }, 'admin')
            return name + ' deleted.'
          },
          { danger: true },
        ),
      )
    }),
  )
}
