import { rows, label, parts, pick, textField, toggle, type Data, type Values } from './fields'
import { row, type Page } from './page'
import { groupId, groupName, sessionGroups } from './sessionCatalog'

const groupStamp = (g: Data) => [
  groupId(g),
  groupName(g),
  label(g, 'defaultDirectory', 'cwd'),
  label(g, 'defaultCheckoutMode', 'checkoutMode'),
  g.worktree,
]
export async function creationDefaults(p: Page, groups: Data[], id: string) {
  const group = groups.find(g => groupId(g) === id)
  if (!group) throw Error('Refresh the group list and try again.')
  const category = groupName(group)
  const data = await p.optional('sessions.groups.defaults', {}, 'write').catch(error=>{
    if (error?.code !== 'FORBIDDEN' && error?.code !== 'UNKNOWN_METHOD') throw error
    return undefined
  })
  const defaults = rows(data?.defaults).find(d => d.name === category)
  const cwd = defaults && label(defaults, 'cwd')
  return { category, ...(cwd ? { cwd } : {}),
    ...(typeof defaults?.worktree === 'boolean' ? { worktree: defaults.worktree } : {}) }
}
export async function freshGroups(p: Page, groups: Data[]) {
  const fresh = await sessionGroups(p)
  if (!fresh || JSON.stringify(fresh.map(groupStamp)) !== JSON.stringify(groups.map(groupStamp)))
    throw Error('The session groups changed. Refresh to avoid replacing another person’s edits.')
}
function groupNameCheck(value: string, groups: Data[]) {
  if (value.length > 128 || groups.some((d) => groupName(d).toLowerCase() === value.toLowerCase()))
    throw Error('Choose a unique group name up to 128 characters.')
}
export function categoryPicker(groups: Data[], selected = '') {
  const keys = new Set(groups.map(groupId))
  let empty = '__none__'
  while (keys.has(empty)) empty += '_'
  const active = groups.find((g) => groupId(g) === selected || groupName(g) === selected)
  // A chat can outlast its group. It keeps the old name until it is moved.
  const lost = !active && selected ? selected : undefined
  return {
    field: pick(
      'category',
      'Group',
      [[empty, 'No group'], ...(lost ? [[lost, lost] as [string, string]] : []), ...groups.map((d): [string, string] => [groupId(d), groupName(d)])],
      active ? groupId(active) : (lost ?? empty),
    ),
    value: (v: Values) => (v.category === empty ? null : v.category),
  }
}
export async function groupManager(p: Page) {
  const groups = await sessionGroups(p)
  if (!groups) throw Error('Session groups are unavailable.')
  const names = groups.map(groupName)
  // Open Sessions lists read the groups again.
  const changed = (notice: string) => {
    p.wire.changedGroups?.()
    return notice
  }
  const create = p.edit(
    'New group',
    'sessions.groups.put',
    [textField('name', 'Group name')],
    'Add a shared session group.',
    async (v) => {
      await freshGroups(p, groups)
      await p.call('sessions.groups.put', { names: [...names, v.name] }, 'write')
      return changed('Group added.')
    },
    { grant: 'write', validate: (v) => groupNameCheck(v.name, groups) },
  )
  if (create)
    p.group('Organize sessions', [
      row('New group', 'Organize shared sessions without moving local drafts.', create),
    ])
  p.group(
    'Shared groups',
    groups.length
      ? groups.map((group, index) => {
          const name = groupName(group)
          const move = (title: string, to: number) =>
            to >= 0 &&
            to < groups.length &&
            p.edit(
              title,
              'sessions.groups.put',
              [],
              title + ' · ' + name + '. The order is shared with everyone on the gateway.',
              async () => {
                await freshGroups(p, groups)
                const order = names.filter((_, i) => i !== index)
                order.splice(to, 0, name)
                await p.call('sessions.groups.put', { names: order }, 'write')
                return changed('Groups reordered.')
              },
              { grant: 'write', tucked: true },
            )
          const cwd = label(group, 'defaultDirectory', 'cwd')
          const tree =
            group.worktree === true || label(group, 'defaultCheckoutMode', 'checkoutMode') === 'worktree'
          return row(
            name,
            parts(cwd || 'Default folder', tree ? 'New worktree' : 'Use working folder'),
            p.edit(
              'Rename group',
              'sessions.groups.rename',
              [textField('to', 'New name', name)],
              'Rename ' + name + ' for everyone on the gateway.',
              async (v) => {
                await freshGroups(p, groups)
                await p.call('sessions.groups.rename', { name, to: v.to }, 'write')
                return changed('Group renamed.')
              },
              {
                grant: 'write',
                validate: (v) =>
                  groupNameCheck(
                    v.to,
                    groups.filter((g) => g !== group),
                  ),
              },
            ),
            p.edit(
              'Group defaults',
              'sessions.groups.update',
              [
                textField('cwd', 'Working folder', cwd, true),
                toggle('tree', 'New worktree for each session', tree),
              ],
              'Set defaults for sessions created in ' + name + '.',
              async (v) => {
                await freshGroups(p, groups)
                await p.call(
                  'sessions.groups.update',
                  { name, cwd: v.cwd || null, worktree: v.tree === 'true' },
                  'write',
                )
                return changed('Group defaults updated.')
              },
              { grant: 'write' },
            ),
            move('Move up', index - 1),
            move('Move down', index + 1),
            p.edit(
              'Delete group',
              'sessions.groups.delete',
              [],
              'Remove the shared group ' + name + ' and its defaults.',
              async () => {
                await freshGroups(p, groups)
                await p.call('sessions.groups.delete', { name }, 'write')
                return changed('Group removed.')
              },
              { grant: 'write', danger: true },
            ),
          )
        })
      : [row('No session groups')],
  )
}
