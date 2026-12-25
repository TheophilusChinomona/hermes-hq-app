import { record, string } from '../../src/shared/identity'
import {
  at,
  count,
  date,
  label,
  longField,
  parts,
  pick,
  rows,
  safe,
  size,
  text,
  textField,
  validKey,
  type Data,
} from './fields'
import { body, row, screen, type Page } from './page'
import { decoded, picture, save } from './transfers'
import { skillManager } from './skills'
import { schedules } from './schedules'
import { memorySettings } from './memory'

const limit = 160000
const markdown = (name: string) => /\.(md|markdown|mdx)$/i.test(name)
const metadata = (d: Data) =>
  parts(
    d.mimeType,
    size(d.size),
    date(d.updatedAtMs),
    d.truncated ? 'Preview shortened' : '',
  )
const matches = (item: Data, key: string, value: string) => item[key] === undefined || item[key] === value
const relative = (path: string) =>
  !!path &&
  path.length <= 2048 &&
  !/[\\\x00-\x1f]/.test(path) &&
  !path.split('/').some((k) => !k || k === '.' || k === '..')
const identity = (a: Data) => ({
  name: text(at(a, 'identity', 'name')) || label(a, 'name', 'id'),
  emoji: text(at(a, 'identity', 'emoji')),
})
async function agents(p: Page) {
  const response = await p.optional('agents.list')
  const all = rows(response?.agents).filter((a) => validKey(text(a.id)) && safe(a.id) === a.id)
  return { all, fallback: text(response?.defaultId) || 'main' }
}
const fileVersion = (f: Data) => {
  const hash = text(f.hash)
  if (hash) return /^[0-9a-f]{64}$/i.test(hash) ? { expectedHash: hash } : undefined
  if (f.missing === true) return { expectedMissing: true }
}
async function coreFile(p: Page, agentId: string, name: string) {
  const data = await p.call('agents.files.get', { agentId, name })
  const file = record(data.file ?? data)
  if (
    !matches(data, 'agentId', agentId) ||
    !matches(file, 'agentId', agentId) ||
    !matches(file, 'name', name) ||
    (typeof file.content !== 'string' && !(file.missing === true && !file.hash))
  )
    throw Error('The file changed. Reopen it from Agent files.')
  return file
}
function coreView(agentId: string, name: string, draft?: string) {
  return screen(name, async (p) => {
    const file = await coreFile(p, agentId, name)
    const original = string(file.content)
    const expected = fileVersion(file)
    const protectedFile = safe(original, limit) !== original || file.truncated === true
    const conflict = draft !== undefined
    const initial = draft ?? original
    const missing = expected?.expectedMissing === true
    const action = conflict ? 'Overwrite file' : missing ? 'Create file' : 'Edit file'
    const edit =
      !protectedFile &&
      expected &&
      p.edit(
        action,
        'agents.files.set',
        [
          {
            ...longField(
              'content',
              'File contents',
              initial,
              true,
              'Keep the file empty to clear its contents.',
              limit,
            ),
            markdown: markdown(name),
          },
        ],
        (conflict ? 'Replace the latest gateway copy of ' : 'Save ') +
          name +
          ' for @' +
          agentId +
          '. This may change how the agent behaves.',
        async (v) => {
          const current = await coreFile(p, agentId, name)
          if (
            JSON.stringify(fileVersion(current)) !== JSON.stringify(expected) ||
            current.content !== file.content ||
            current.truncated === true
          ) {
            if (
              safe(v.content, limit) !== v.content ||
              safe(current.content, limit) !== string(current.content) ||
              !fileVersion(current) ||
              current.truncated === true
            )
              throw Error('The file changed. Copy your edits before reloading the gateway version.')
            return {
              notice: 'The file changed while you were editing. Compare both versions before replacing it.',
              next: coreView(agentId, name, v.content),
              replace: true,
            }
          }
          await p.call('agents.files.set', { agentId, name, content: v.content, ...expected }, 'admin')
          return { notice: 'Saved ' + name + '.', next: coreView(agentId, name), replace: true }
        },
        {
          sensitive: true,
          danger: conflict,
          validate: (v) => {
            if (!missing && v.content === original) throw Error('Change the file before saving.')
          },
        },
      )
    p.group('@' + agentId, [
      row(
        name,
        parts(
          missing ? 'Missing' : metadata(file),
          protectedFile
            ? 'Protected or oversized content. Edit on the gateway.'
            : !expected
              ? 'The gateway didn’t return a file version.'
              : !edit
                ? 'Read-only'
                : '',
        ),
        edit,
        conflict && p.link('Reload gateway copy', coreView(agentId, name)),
      ),
      {
        ...body(
          conflict ? 'Gateway version' : 'Contents',
          original || (missing ? 'This file has not been created.' : 'Empty file'),
        ),
        markdown: markdown(name) && !!original,
      },
      conflict && body('Your edits', draft || 'Empty file'),
    ])
  })
}
export function filePreview(p: Page, file: Data, name: string, method: string) {
  const encoding = text(file.encoding).toLowerCase() || 'utf8'
  const raw = string(file.content)
  const image = /^image\/(png|jpeg|gif|webp)$/i.test(text(file.mimeType))
  const binary = encoding === 'base64'
  const data = binary ? decoded(raw) : Buffer.from(raw)
  const readable = ['utf8', 'utf-8'].includes(encoding)
  const detail = parts(
    metadata(file),
    raw.length > limit && readable ? 'Showing the first ' + limit + ' characters' : '',
  )
  p.group('Preview', [
    row(
      name,
      detail,
      binary &&
        image &&
        p.host.picture &&
        p.edit(
          'View image',
          method,
          [],
          'Open ' + name + ' in a separate window.',
          () => picture(p, name, data),
          { grant: 'write' },
        ),
      !!data.length &&
        (binary || readable) &&
        !file.truncated &&
        p.host.save &&
        p.edit(
          'Save a copy',
          method,
          [],
          'Choose a location for a copy of ' + name + ' on this Mac.',
          () => save(p, name, data),
          { grant: 'write', sensitive: true },
        ),
    ),
    readable
      ? { ...body('Contents', raw || 'Empty file'), markdown: markdown(name) }
      : !image && row('Binary file', 'A text preview is unavailable.'),
  ])
}
function folder(agentId: string, path = '', offset = 0) {
  return screen(path || 'Workspace files', async (p) => {
    const data = await p.call('agents.workspace.list', {
      agentId,
      ...(path ? { path } : {}),
      offset,
      limit: 200,
    })
    if (!matches(data, 'agentId', agentId) || !matches(data, 'path', path))
      throw Error('The workspace changed. Reopen this folder.')
    const entries = rows(data.entries)
    const more = offset + entries.length
    p.group(
      parts(
        '@' + agentId,
        path || 'Workspace',
        data.totalEntries !== undefined ? count(data.totalEntries, 'item') : '',
      ),
      [
        ...entries.map((item) => {
          const key = text(item.path)
          const name = text(item.name)
          const dir = text(item.kind).toLowerCase() === 'directory'
          if (!relative(key) || !name || key !== (path ? path + '/' : '') + name || name.includes('/')) return
          const show = screen(name, async (next) => {
            const result = await next.call('agents.workspace.get', { agentId, path: key })
            const file = record(result.file ?? result)
            if (
              !matches(result, 'agentId', agentId) ||
              !matches(file, 'agentId', agentId) ||
              !matches(file, 'path', key) ||
              typeof file.content !== 'string'
            )
              throw Error('This file changed. Reopen the folder.')
            filePreview(next, file, name, 'agents.workspace.get')
          })
          return row(
            name,
            parts(dir ? 'Folder' : '', metadata(item)),
            dir
              ? p.link('Open folder', folder(agentId, key))
              : p.can('agents.workspace.get') && p.link('Preview file', show),
          )
        }),
        !entries.length && row('Empty folder'),
        entries.length > 0 &&
          (more < Number(data.totalEntries) || data.hasMore === true) &&
          row('More files', more + ' shown', p.link('Next files', folder(agentId, path, more))),
      ],
    )
  })
}
function tools(agentId: string) {
  return screen('Tool catalog', async (p) => {
    const groups = rows((await p.call('tools.catalog', { agentId, includePlugins: true })).groups)
    p.group('@' + agentId, [
      row('Available tools', 'Session rules may restrict which tools the agent can use.'),
    ])
    for (const group of groups)
      p.group(
        label(group, 'label', 'id') || 'Tools',
        rows(group.tools).map((t) => row(label(t, 'label', 'name', 'id'), parts(t.id, t.description))),
      )
    if (!groups.length) p.group('Catalog', [row('No tools found')])
  })
}
async function detail(p: Page, agentId: string) {
  const { all, fallback } = await agents(p)
  const agent = all.find((a) => a.id === agentId)
  if (!agent && all.length) throw Error('This agent is no longer listed.')
  const a = identity(agent || { id: agentId })
  const change =
    agent &&
    p.edit(
      'Edit identity',
      'agents.update',
      [textField('name', 'Name', a.name), textField('emoji', 'Emoji', a.emoji, true)],
      'Update the shared identity of @' + agentId + ' on this gateway.',
      async (v) => {
        const fresh = (await agents(p)).all.find((a) => a.id === agentId)
        if (!fresh || JSON.stringify(identity(fresh)) !== JSON.stringify(a))
          throw Error('The identity changed. Reload this agent.')
        await p.call(
          'agents.update',
          {
            agentId,
            ...(v.name !== a.name ? { name: v.name } : {}),
            ...(v.emoji && v.emoji !== a.emoji ? { emoji: v.emoji } : {}),
          },
          'admin',
        )
        p.wire.changedAgent?.()
        return 'Agent identity updated.'
      },
      {
        validate: (v) => {
          if (v.name === a.name && (!v.emoji || v.emoji === a.emoji))
            throw Error('Change the name or emoji first.')
        },
      },
    )
  p.group('Agent', [
    {
      ...row(
      a.name,
      parts(
        '@' + agentId,
        agentId === fallback ? 'Default' : '',
        agent?.kind,
        at(agent, 'model', 'primary') || agent?.model,
      ),
      change,
      all.length > 1 &&
        p.link('Choose agent', (v) => screen('Agent files', (next) => detail(next, v.id)), [
          pick(
            'id',
            'Agent',
            all.map((item) => [text(item.id), parts(identity(item).name, '@' + item.id)]),
            agentId,
          ),
        ]),
      ),
      bot: agentId,
    },
  ])
  await p.part('Core files', async () => {
    const list = await p.optional('agents.files.list', { agentId })
    if (!list) return
    if (!matches(list, 'agentId', agentId)) throw Error('The agent changed. Refresh to see current files.')
    const files = rows(list.files).filter((f) => /^[\w.-]+\.md$/i.test(text(f.name)))
    for (const optional of [false, true]) {
      p.group(
        optional ? 'Optional files' : parts('Core files', list.workspace),
        files
          .filter((f) => (f.missing === true && f.expectedAbsent === true) === optional)
          .map((f) => {
            const name = text(f.name)
            return row(
              name,
              f.missing ? 'Missing' : metadata(f),
              p.can('agents.files.get') && p.link('Open file', coreView(agentId, name)),
            )
          }),
      )
    }
    if (!files.length) p.group('Core files', [row('No agent files')])
  })
  p.group('Workspace', [
    p.can('agents.workspace.list') &&
      row('Browse workspace', 'Folders, text and images', p.link('Browse workspace', folder(agentId))),
    p.can('tools.catalog') && row('Tool catalog', 'Includes plugins', p.link('Tool catalog', tools(agentId))),
    p.can('cron.list') &&
      row(
        'Agent automations',
        'Scheduled jobs for this agent',
        p.link(
          'Agent automations',
          screen('Agent automations', (next) => schedules(next, agentId)),
        ),
      ),
    agentId === p.profile &&
      p.can('skills.status') &&
      row('Skills and tools', '', p.link('Skills and tools', screen('Skills and tools', skillManager))),
    agentId === p.profile &&
      p.can('config.get') &&
      row('Memory settings', '', p.link('Memory settings', screen('Memory settings', memorySettings))),
  ])
}
export async function agentFiles(p: Page, agentId = p.profile) {
  await detail(p, agentId)
}
