import { label, parts, pick, rows, safe, text, textField, type Data } from './fields'
import { row, screen, type Page } from './page'

export const projectRoot = (d: Data) => label(d, 'repoRoot', 'root', 'path')
export const projectName = (d: Data) => label(d, 'displayName', 'name', 'id') || projectRoot(d)
export async function projectList(p: Page) {
  const list = await p.optional('projects.list', { includeObserved: true })
  return { registered: rows(list?.projects), observed: rows(list?.observedProjects) }
}
function gitRemote(raw: string) {
  const url = URL.parse(raw)
  if (
    !raw ||
    safe(raw) !== raw ||
    /[\s\\?#]/.test(raw) ||
    !(
      /^git@[\w.-]+:[\w./-]+$/.test(raw) ||
      (url &&
        ['https:', 'ssh:'].includes(url.protocol) &&
        !url.password &&
        (!url.username || (url.protocol === 'ssh:' && url.username === 'git')) &&
        url.pathname.length > 1)
    )
  )
    throw Error('Use an HTTPS or SSH Git address without embedded credentials.')
  return raw
}
function add(p: Page, git: boolean, target = '', name = '') {
  if (target && safe(target) !== target) return
  const method = git ? 'projects.add' : 'projects.register'
  return p.operation(
    git ? 'Add Git project' : 'Register folder',
    method,
    [
      ...(target ? [] : [textField('target', git ? 'Git URL' : 'Folder on gateway')]),
      textField('name', 'Project name', name, true),
    ],
    git
      ? 'Clone ' + (target || 'this repository') + ' on the gateway and register it as a project.'
      : 'Register ' + (target || 'this gateway folder') + ' as a project.',
    (v) => {
      const input = target || v.target
      if (!git && !/^(?:\/|~\/|[a-z]:[\\/])/i.test(input))
        throw Error('Use an absolute folder path on the gateway.')
      return {
        ...(git ? { gitUrl: gitRemote(input) } : { path: input }),
        ...(v.name ? { name: v.name } : {}),
      }
    },
    { sensitive: true, timeout: 90000, done: 'Project registered.' },
  )
}
function find(p: Page) {
  return (
    p.can('projects.searchRemote') &&
    p.link(
      'Search repositories',
      (v) =>
        screen('Search repositories', async (next) => {
          const result = await next.call('projects.searchRemote', { query: v.query })
          const items = rows(result.projects)
          next.group(
            'Remote repositories',
            result.credential === 'missing'
              ? [row('Connect GitHub on your gateway to search repositories.')]
              : items.length
                ? items.map((d) => {
                    const raw = label(d, 'gitUrl', 'cloneUrl')
                    let url = ''
                    try {
                      url = gitRemote(raw)
                    } catch {}
                    return row(
                      label(d, 'fullName', 'name') || url || 'Unavailable repository',
                      parts(d.description, url),
                      !!url && add(next, true, url, text(d.name)),
                    )
                  })
                : [row('No matching repositories')],
          )
        }),
      [textField('query', 'Search by repository or owner')],
    )
  )
}
export function removeProject(p: Page, d: Data) {
  const id = text(d.id)
  const name = projectName(d)
  if (!id) return
  const stamp = (item: Data) =>
    JSON.stringify([projectName(item), projectRoot(item), item.source, item.remote, item.gitUrl])
  return p.edit(
    'Remove project',
    'projects.remove',
    [
      pick('mode', 'Removal', [
        ['registry', 'Remove from registry only'],
        ['checkout', 'Also delete the local checkout'],
      ]),
    ],
    'Remove ' +
      name +
      ' (' +
      projectRoot(d) +
      ') from the gateway. Deleting the checkout can permanently discard local changes.',
    async (v) => {
      const list = (await projectList(p)).registered.filter((item) => item.id === id)
      if (list.length !== 1 || stamp(list[0]) !== stamp(d))
        throw Error('The project changed. Refresh the project list.')
      await p.call('projects.remove', { id, deleteCheckout: v.mode === 'checkout' }, 'admin', 45000)
      return 'Project removed.'
    },
    { danger: true },
  )
}
export async function projects(p: Page) {
  const { registered, observed } = await projectList(p)
  p.group('Add project', [
    row(
      'Connect a repository',
      'Clone a Git project, register a folder or search your linked account.',
      add(p, true),
      add(p, false),
      find(p),
    ),
  ])
  p.group(
    'Projects',
    registered.length
      ? registered.map((d) => {
          const remote = label(d, 'remote', 'gitUrl')
          const clean = URL.parse(remote)
          const location = clean ? clean.host + clean.pathname : remote.replace(/^.*@/, '').split(/[?#]/)[0]
          return row(projectName(d), parts(d.source, projectRoot(d), location), removeProject(p, d))
        })
      : [row('No registered projects')],
  )
  p.group(
    'Observed projects',
    observed.map((d) => {
      const root = projectRoot(d)
      return !!root && row(projectName(d), root, add(p, false, root, text(d.displayName)))
    }),
  )
}
