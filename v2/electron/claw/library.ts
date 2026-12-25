import { record, string } from '../../src/shared/identity'
import {
  at,
  label,
  longField,
  parts,
  pick,
  rows,
  safe,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page, type Choice } from './page'
import { chats } from './sessions'

const grant = 'write'
export function skillSlug(value: string) {
  const slug = value.trim()
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug))
    throw Error('Use 1 to 63 lowercase letters, numbers or hyphens, starting with a letter or number.')
  return slug
}
function fileName(path: string) {
  if (
    !path ||
    path.length > 512 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    /[:\x00-\x1F\x7F]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..') ||
    path.toLowerCase() === 'skill.md'
  )
    throw Error('Choose a relative support file path distinct from SKILL.md.')
  return path
}
const maxText = 128000
const nonText = (file: Data) => !!file.encoding && file.encoding !== 'utf8'
const missingContent = (file: Data) => typeof file.content !== 'string'
const canEditText = (content: string) =>
  content === safe(content, maxText) && !/__openclaw_redacted__|\[redacted\]/i.test(content)
const contentField = (value = '') =>
  longField('content', 'SKILL.md', value, false, 'Use Markdown for the skill instructions.', maxText)
const canMake = (p: Page) =>
  p.operation(
    'Create skill',
    'skills.library.save',
    [textField('slug', 'Skill slug'), contentField()],
    'Create a new skill in your library.',
    (v) => ({ slug: skillSlug(v.slug), content: v.content, expectedRevision: null }),
    { grant, sensitive: true },
  )
function editFiles(p: Page, entry: Data, content: string, files: Data[], editable: boolean) {
  const slug = text(entry.slug)
  const revision = text(entry.revision)
  const skillId = text(entry.skillId)
  const supports = files.map((f) => text(f.path))
  const base = { skillId, expectedRevision: revision, slug, content }
  const save = (retained: string[], params: Data = {}) => ({
    ...base,
    ...(retained.length ? { retainFiles: retained } : {}),
    ...params,
  })
  const enabled =
    editable &&
    canEditText(content) &&
    supports.every((path) => !!path && safe(path) === path) &&
    new Set(supports).size === files.length
  const editor = (file?: Data) => {
    if (!enabled || (file && (nonText(file) || missingContent(file) || !canEditText(file.content as string)))) return
    const name = text(file?.path)
    return p.operation(
      file ? 'Edit file' : 'Add support file',
      'skills.library.save',
      [
        ...(!file ? [textField('path', 'Relative path', '', false, 'For example, references/guide.md')] : []),
        longField('content', 'File content', file?.content, true, 'UTF-8 text', maxText),
        toggle('executable', 'Executable', file?.executable),
      ],
      file ? 'Update ' + name + ' for ' + slug + '.' : 'Add a support file to ' + slug + '.',
      (v) => {
        const path = fileName(name || v.path)
        if (!file && supports.includes(path)) throw Error('A file already uses this name.')
        return save(
          supports.filter((item) => item !== path),
          { files: [{ path, content: v.content, encoding: 'utf8', executable: v.executable === 'true' }] },
        )
      },
      { grant, sensitive: true },
    )
  }
  p.group('Instructions', [
    body(
      'SKILL.md',
      content || 'No instructions.',
      enabled &&
        p.operation(
          'Edit skill',
          'skills.library.save',
          [textField('slug', 'Skill slug', slug), contentField(content)],
          'Replace the instructions for ' + slug + ' and keep its support files.',
          (v) => save(supports, { slug: skillSlug(v.slug), content: v.content }),
          { grant, sensitive: true },
        ),
      editor(),
    ),
    editable &&
      !enabled &&
      row('Editing unavailable', 'Protected or oversized content cannot be safely replaced here.'),
  ])
  p.group(
    'Support files',
    files.map((file) => {
      const name = text(file.path)
      const binary = nonText(file)
      const unavailable = !binary && missingContent(file)
      return body(
        parts(
          name,
          file.executable ? 'Executable' : '',
          binary ? 'Non-text file (' + text(file.encoding) + ')' : '',
          unavailable ? 'Content unavailable' : '',
        ),
        binary
          ? 'Non-text content cannot be edited here.'
          : unavailable
            ? 'File content is unavailable and cannot be edited here.'
            : (file.content as string) || 'Empty file',
        editor(file),
        enabled &&
          p.operation(
            'Remove file',
            'skills.library.save',
            [],
            'Remove ' + name + ' from ' + slug + '.',
            save(supports.filter((path) => path !== name)),
            { grant, danger: true },
          ),
      )
    }),
  )
}
function libraryEntry(known: Data, sessionKey: string) {
  const skillId = text(known.skillId)
  return screen(label(known, 'slug', 'skillId'), async (p) => {
    const result = await p.call('skills.library.read', { skillId, ...(sessionKey ? { sessionKey } : {}) })
    const entry = { ...known, ...record(result.entry) }
    if (entry.skillId !== skillId || entry.removed === true)
      throw Error('The library selection changed. Refresh the list.')
    const { canEdit, shared, enabled } = entry
    const slug = text(entry.slug)
    const expectedRevision = text(entry.revision)
    const editable = canEdit === true && !!expectedRevision
    const mutate = (action: string, title: string, reason: string, danger = false): Choice =>
      editable &&
      p.operation(
        title,
        'skills.library.mutate',
        [],
        reason + ' · ' + slug + ' · ' + expectedRevision,
        { skillId, expectedRevision, action },
        {
          grant,
          danger,
          sensitive: true,
          done: () => ({ notice: 'Library updated.', next: action === 'remove' ? 'back' : undefined }),
        },
      )
    p.group('Library skill', [
      row(
        slug,
        parts(
          entry.ownerLabel,
          shared ? 'Shared' : 'Private',
          enabled === false ? 'Disabled' : 'Enabled',
          expectedRevision,
        ),
        enabled === false
          ? mutate('enable', 'Enable skill', 'Make this skill available')
          : mutate('disable', 'Disable skill', 'Disable this skill'),
        shared
          ? mutate('unshare', 'Stop sharing', 'Make this skill private', true)
          : mutate('share', 'Share with team', 'Give your team access to this skill and its files'),
        mutate(
          'transfer',
          'Transfer to team',
          'Transfer ownership of this skill and its files to the team',
          true,
        ),
        mutate('remove', 'Remove skill', 'Remove this skill from the library', true),
      ),
    ])
    const files = rows(result.files)
    editFiles(
      p,
      entry,
      string(result.content),
      files,
      editable &&
        typeof result.content === 'string' &&
        files.length === (Array.isArray(result.files) ? result.files.length : 0),
    )
    const choices = rows(result.revisions)
      .map((r) => text(r.revision))
      .filter((r) => r && r !== expectedRevision)
    if (choices.length)
      p.group('Revision history', [
        row(
          choices.length + ' earlier revisions',
          choices.join(', '),
          editable &&
            p.operation(
              'Roll back',
              'skills.library.mutate',
              [pick('revision', 'Restore revision', choices)],
              'Replace ' + slug + ' with the selected revision.',
              (v) => ({ skillId, expectedRevision, action: 'rollback', revision: v.revision }),
              { grant, danger: true },
            ),
        ),
      ])
  })
}
function selection(p: Page, fields: [string, string][], scope: string, sessionKey: string) {
  return p.link(
    'Filter library',
    (v) =>
      screen('Filtered library', (page) => skillLibrary(page, v.scope, v.session === '-' ? '' : v.session)),
    [
      pick(
        'scope',
        'Ownership',
        [
          ['all', 'All skills'],
          ['mine', 'My skills'],
          ['team', 'Team skills'],
        ],
        scope,
      ),
      pick(
        'session',
        'Conversation',
        [['-', 'No conversation'], ...fields],
        sessionKey || '-',
        'Choose a chat to view and change its pinned skills.',
      ),
    ],
  )
}
export async function skillLibrary(p: Page, scope = 'all', sessionKey = '') {
  const choices = await chats(p)
  if (sessionKey && !choices.some(([key]) => key === sessionKey))
    throw Error('Choose this conversation again from the library.')
  const title = choices.find(([key]) => key === sessionKey)?.[1]
  const data = await p.call('skills.library.list', { scope, ...(sessionKey ? { sessionKey } : {}) })
  const selected = new Set(rows(at(data, 'session', 'selections')).map((r) => text(r.skillId)))
  p.group('Skill library', [
    row(
      scope === 'all' ? 'All skills' : scope === 'mine' ? 'My skills' : 'Team skills',
      parts(title, data.defaultSelectionNotice) || 'Skills people on this gateway wrote or installed.',
      selection(p, choices, scope, sessionKey),
      canMake(p),
    ),
  ])
  const items = rows(data.entries).filter((e) => e.removed !== true && e.skillId)
  p.group(
    'Skills',
    items.length
      ? items.map((entry) => {
          const skillId = text(entry.skillId),
            slug = label(entry, 'slug', 'skillId')
          const pinned = selected.has(skillId)
          const revision = text(entry.revision)
          return row(
            slug,
            parts(
              pinned ? 'Pinned' : '',
              entry.ownerLabel,
              entry.description,
              entry.shared ? 'Shared' : '',
              entry.enabled === false ? 'Disabled' : '',
            ),
            p.can('skills.library.read') && p.link('Open ' + slug, libraryEntry(entry, sessionKey)),
            !!sessionKey &&
              p.operation(
                pinned ? 'Unpin from conversation' : 'Pin to conversation',
                'skills.library.activate',
                [],
                (pinned ? 'Unpin ' : 'Pin ') +
                  slug +
                  (pinned ? ' from ' : ' to ') +
                  title +
                  ' · ' +
                  sessionKey,
                {
                  sessionKey,
                  skillId,
                  action: pinned ? 'detach' : 'attach',
                  ...(!pinned && revision ? { revision } : {}),
                },
                { grant, sensitive: !pinned },
              ),
          )
        })
      : [row('No skills match this selection')],
  )
}
export const importSkill = (p: Page, ref: string, slug: string, version: string) =>
  p.operation(
    'Import to library',
    'skills.library.import',
    [textField('slug', 'Library slug', slug)],
    'Import ' + parts(ref, version) + ' into your personal skill library.',
    (v: Values) => ({
      slug: skillSlug(v.slug),
      source: { kind: 'clawhub', slug: ref, ...(version ? { version } : {}) },
    }),
    { grant, sensitive: true },
  )
