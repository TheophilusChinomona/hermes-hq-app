import { isIP } from 'node:net'
import { label, parts, pick, rows, safe, text, textField, type Data } from './fields'
import { row, screen, type Page } from './page'

export const projectRoot = (d: Data) => label(d, 'repoRoot', 'root', 'path')
export const projectName = (d: Data) => label(d, 'displayName', 'name', 'id') || projectRoot(d)
export async function projectList(p: Page) {
  const list = await p.optional('projects.list', { includeObserved: true })
  return { registered: rows(list?.projects), observed: rows(list?.observedProjects) }
}
const dnsHost = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

function validGitHost(host: string) {
  if (!host || host.length > 253 || isIP(host) || !dnsHost.test(host)) return false
  const tld = host.slice(host.lastIndexOf('.') + 1)
  return /^[a-z][a-z0-9-]{1,62}$/i.test(tld) && !tld.endsWith('-')
}

function validGitPath(path: string, leadingSlash: boolean) {
  if (leadingSlash) {
    if (!path.startsWith('/')) return false
    path = path.slice(1)
  } else if (path.startsWith('/')) {
    return false
  }
  if (!path) return false
  const segments = path.split('/')
  return segments.every(
    (segment) =>
      !!segment &&
      segment !== '.' &&
      segment !== '..' &&
      !segment.startsWith('-') &&
      /^[\w.+~-]+$/.test(segment),
  )
}

export function gitRemote(raw: string) {
  const invalid = () => {
    throw Error('Use an HTTPS or SSH Git address without embedded credentials.')
  }
  if (!raw || raw.length > 2048 || safe(raw) !== raw || /[\s\\?#\x00-\x1f\x7f]/.test(raw)) invalid()
  const scp = /^git@([^:/@]+):(.+)$/.exec(raw)
  if (scp) {
    if (!validGitHost(scp[1]) || !validGitPath(scp[2], false)) invalid()
    return raw
  }
  const match = /^(https|ssh):\/\/(?:(git)@)?([^/:@#?\\]+)(?::(\d{1,5}))?(\/[^#?\\]+)$/.exec(raw)
  const url = URL.parse(raw)
  if (
    !match ||
    !url ||
    !['https:', 'ssh:'].includes(url.protocol) ||
    url.password ||
    (match[2] && match[1] !== 'ssh') ||
    (url.username && !(url.protocol === 'ssh:' && url.username === 'git')) ||
    !validGitHost(match[3]) ||
    url.hostname.toLowerCase() !== match[3].toLowerCase() ||
    (match[4] && (Number(match[4]) < 1 || Number(match[4]) > 65535 || String(Number(match[4])) !== match[4])) ||
    !validGitPath(match[5], true) ||
    url.pathname !== match[5]
  )
    invalid()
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
    p.can('projects.searchRemote', 'write') &&
    p.link(
      'Search repositories',
      (v) =>
        screen('Search repositories', async (next) => {
          const result = await next.call('projects.searchRemote', { query: v.query }, 'write')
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
  const connect = row('Connect a repository', '', add(p, true), add(p, false), find(p))
  if (connect.actions?.length) p.group('Add project', [connect])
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
