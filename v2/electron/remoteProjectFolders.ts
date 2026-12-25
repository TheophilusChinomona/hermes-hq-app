import { randomUUID } from 'node:crypto'
import { errorText, record, string } from '../src/shared/identity'
import type { ProjectFolderPage, ProjectFolderRequest } from '../src/shared/types'
import { pathStyle } from './remoteFolders'
import { gatewayFilePath, type RemoteFiles } from './remoteFiles'

const expired = 'Choose the project folder again.'

// The gateway user's home, from the default Bot's folder in the profile list.
export function gatewayHome(answer: unknown) {
  const { profiles } = record(answer)
  const rows = (Array.isArray(profiles) ? profiles : []).map(record)
  const path = string(
    (rows.find((row) => row.is_default === true) ?? rows.find((row) => row.name === 'default'))?.path,
  ).trim()
  const found = /^(.+?)[\\/]\.hermes(?:[\\/]|$)/.exec(path)?.[1] ?? ''
  return pathStyle(found).isAbsolute(found) ? found : ''
}

// Where the browser opens, best first. The first folder that lists is used.
export function folderStarts(from: string, home: string, cwd: string) {
  const style = pathStyle(home || cwd || from)
  const starts = [from, home && style.join(home, 'Projects'), home, cwd, style.sep === '/' ? '/' : '']
  return [
    ...new Set(
      starts.flatMap((path) =>
        path && gatewayFilePath(path) && style.isAbsolute(path) ? [trimmed(path)] : [],
      ),
    ),
  ]
}

function trimmed(path: string) {
  const style = pathStyle(path)
  const clean = style.normalize(path)
  return clean === style.parse(clean).root ? clean : clean.replace(/[\\/]+$/, '')
}

export function folderReason(code: string) {
  switch (code.toLowerCase()) {
    case 'not-found':
    case 'enoent':
      return 'This folder isn’t there anymore.'
    case 'permission-denied':
    case 'eacces':
    case 'eperm':
      return 'Hermes isn’t allowed to open this folder.'
    case 'not-a-directory':
    case 'enotdir':
      return 'This isn’t a folder.'
    default:
      return 'This folder couldn’t be opened.'
  }
}

type Browse = { grant: string; profile: string; owner: string; home: string; path: string; turn: number }

// Browse the folders on the gateway's own computer. The window names a folder
// inside the one it is shown, or goes up. The path is kept here, and only a
// folder the user has settled on can become a project folder.
export class RemoteProjectFolders {
  private browse?: Browse
  private chosen = new Map<string, { profile: string; owner: string }>()
  constructor(private files: Pick<RemoteFiles, 'http' | 'identity'>) {}

  isChosen(path: unknown) {
    const known = typeof path === 'string' ? this.chosen.get(path) : undefined
    if (!known) return false
    try {
      return this.owner(known.profile, path as string) === known.owner
    } catch {
      return false
    }
  }

  async run(q: ProjectFolderRequest): Promise<ProjectFolderPage> {
    if (q.action === 'start') return this.start(q.profile, q.from)
    const browse = this.browse
    if (!browse || browse.grant !== q.grant || browse.profile !== q.profile) throw Error(expired)
    this.check(browse)
    const style = pathStyle(browse.path)
    if (q.action === 'use') {
      const page = await this.list(browse, browse.path)
      if (page.error) return page
      this.chosen.set(browse.path, { profile: browse.profile, owner: browse.owner })
      while (this.chosen.size > 200) this.chosen.delete(this.chosen.keys().next().value!)
      return page
    }
    if (q.action === 'retry') return this.list(browse, browse.path)
    if (q.action === 'up') return this.list(browse, style.dirname(browse.path))
    if (q.action !== 'open' || !folderName(q.name)) throw Error('Choose a folder from the list.')
    return this.list(browse, style.join(browse.path, q.name))
  }

  private owner(profile: string, path: string) {
    return this.files.identity({ profile, sid: '', path })
  }
  private check(browse: Browse) {
    if (this.browse !== browse || this.owner(browse.profile, browse.path) !== browse.owner)
      throw Error(expired)
  }

  private async start(profile: string, from?: string) {
    const owner = this.owner(profile, '/')
    const ask = (path: string) =>
      this.files.http({ profile, path, includeDefaultProfile: true }).catch(() => ({}))
    const [profiles, fallback] = await Promise.all([ask('/api/profiles'), ask('/api/fs/default-cwd')])
    const home = gatewayHome(profiles)
    // A folder this window chose before is the only path it may name.
    const starts = folderStarts(from && this.isChosen(from) ? from : '', home, string(record(fallback).cwd))
    const browse = (this.browse = {
      grant: randomUUID(),
      profile,
      owner,
      home,
      path: starts.at(-1) ?? '/',
      turn: 0,
    })
    let page: ProjectFolderPage | undefined
    for (const path of starts.length ? starts : ['/']) {
      page = await this.list(browse, path)
      if (!page.error) break
    }
    return page!
  }

  private async list(browse: Browse, path: string): Promise<ProjectFolderPage> {
    if (!gatewayFilePath(path)) throw Error(expired)
    this.check(browse)
    const turn = ++browse.turn
    let folders: string[] = [],
      error: string | undefined
    try {
      const answer = await this.files.http({
        profile: browse.profile,
        path: '/api/fs/list',
        query: { path },
        includeDefaultProfile: true,
      })
      if (answer.error || !Array.isArray(answer.entries)) error = folderReason(string(answer.error))
      else
        folders = answer.entries
          .map(record)
          .flatMap((row) => (row.isDirectory === true && folderName(row.name) ? [string(row.name)] : []))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    } catch (failure) {
      error = errorText(failure)
    }
    this.check(browse)
    // A slow answer must not move the browser off the folder opened after it.
    if (turn !== browse.turn) throw Error(expired)
    browse.path = path
    const style = pathStyle(path),
      { home } = browse,
      up = style.dirname(path)
    const inside = home && (path === home || path.startsWith(home + style.sep))
    return {
      grant: browse.grant,
      path,
      name: style.basename(path) || path,
      shown: inside ? '~' + path.slice(home.length) : path,
      folders,
      ...(up === path ? {} : { up: style.basename(up) }),
      ...(error ? { error } : {}),
    }
  }
}

const folderName = (name: unknown): name is string =>
  typeof name === 'string' &&
  !!name &&
  name.length <= 255 &&
  name !== '.' &&
  name !== '..' &&
  !/[\\/\0]/.test(name)
