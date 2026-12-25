import { publicRepository } from '../src/shared/projectRequests'
import { record, string } from '../src/shared/identity'
import { checksOf, readPullStatus, sizeOf } from '../src/shared/pullStatus'
import type { Ops } from '../src/shared/types'
import { GatewayHttpError, unreadableResponse, type GatewayHttp } from './gatewayHttp'

const root = '/api/plugins/hermes-hq-push/sessions/'
const identifier = (s: string) =>
  typeof s === 'string' && s.length > 0 && s.length <= 512 && !/[\x00-\x1f]/.test(s)
const repoName = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/
function folder(path: string) {
  return (
    identifier(path) &&
    path.startsWith('/') &&
    path !== '/' &&
    !path.split('/').some((p) => p === '.' || p === '..')
  )
}
function repository(value: unknown) {
  const r = record(value)
  if (!string(r.path)) throw Error('The gateway returned an incomplete repository.')
  return {
    path: string(r.path),
    main: string(r.main),
    publicRepo: string(r.public_repo),
    mirror: r.mirror === true,
  }
}
function facts(value: unknown) {
  const item = record(value),
    checks = record(item.checks)
  const url = string(item.url)
  const lines = (list: unknown) =>
    Array.isArray(list)
      ? list
          .slice(0, 100)
          .map((raw) => {
            const r = record(raw)
            return (
              string(raw) ||
              [r.name ?? r.path ?? r.filename, r.conclusion ?? r.status ?? r.state, r.summary]
                .map(string)
                .filter(Boolean)
                .join(' · ')
            ).slice(0, 512)
          })
          .filter(Boolean)
      : []
  const patches = Array.isArray(item.files)
    ? item.files.slice(0, 50).flatMap((file) => {
        const { path, patch, binary, patch_cut } = record(file)
        if (binary || !identifier(string(path)) || typeof patch !== 'string' || !patch) return []
        return [
          {
            path: string(path),
            patch: patch.slice(0, 20000),
            cut: patch_cut === true || patch.length > 20000,
          },
        ]
      })
    : []
  // The iPhone's file rows: the counts, or why there is no diff to show.
  const amount = (n: unknown) => (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0)
  const changes = (Array.isArray(item.files) ? item.files.slice(0, 50) : []).flatMap((raw) => {
    const { path, additions, deletions, binary, patch, patch_cut } = record(raw)
    if (!identifier(string(path))) return []
    return [
      {
        path: string(path),
        ...(binary === true
          ? { note: 'binary' as const }
          : {
              counts: '+' + amount(additions) + ' −' + amount(deletions),
              ...(!patch && patch_cut === true && { note: 'large' as const }),
            }),
      },
    ]
  })
  const tally = checksOf(item.checks),
    size = sizeOf(item.size)
  return {
    ...(tally && { tally }),
    changes,
    more: changes.length && size ? Math.max(0, size.files - changes.length) : 0,
    patches,
    failed: checks.state === 'failed',
    number:
      typeof item.number === 'number' && Number.isSafeInteger(item.number) && item.number > 0
        ? item.number
        : undefined,
    state: string(item.state) || 'unknown',
    title: string(item.title).slice(0, 400),
    branch: string(item.branch),
    base: string(item.base),
    repo: string(item.repo),
    checks: lines(checks.runs),
    files: lines(item.files),
    comments: Array.isArray(item.comments)
      ? item.comments
          .slice(0, 50)
          .map((c) =>
            [string(record(c).author), string(record(c).body) || string(c)]
              .filter(Boolean)
              .join(' · ')
              .slice(0, 2000),
          )
          .filter(Boolean)
      : [],
    summary: [
      string(checks.state),
      ...['files', 'additions', 'deletions'].flatMap((k) => {
        const n = record(item.size)[k]
        return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? [n + ' ' + k] : []
      }),
    ]
      .filter(Boolean)
      .join(' · '),
    url: /^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9]\d*$/.test(url)
      ? url
      : undefined,
  }
}
export async function reviewProject(
  service: GatewayHttp,
  q: Ops['projectReview'][0],
): Promise<Ops['projectReview'][1]> {
  const { profile } = q
  if (q.kind === 'repo') {
    const result = await service({ profile, path: root + 'pr-repos' })
    if (!Array.isArray(result.repos)) throw Error('Repository links require the HQ gateway add-on.')
    const match = result.repos.find((r) => record(r).project === q.project)
    const repos = result.repos.slice(0, 500).map(record)
    return {
      repository: match ? repository(match) : undefined,
      folders: [...new Set(repos.map((r) => string(r.path)).filter(folder))],
      destinations: [
        ...new Set(repos.map((r) => string(r.public_repo)).filter((name) => repoName.test(name))),
      ],
    }
  }
  if (q.kind !== 'status' || !identifier(q.id)) throw Error('Choose a saved project chat.')
  const result = await service({
    profile,
    path: root + 'pr-status',
    method: 'POST',
    body: { sessions: [{ profile, id: q.id }], fresh: true, ...(q.brief !== true && { detail: true }) },
  })
  const match =
    Array.isArray(result.sessions) &&
    result.sessions.find((r) => record(r).profile === profile && record(r).id === q.id)
  if (!match) throw Error('The gateway did not return this chat’s review status.')
  const item = record(match)
  const items = (Array.isArray(item.items) && item.items.length ? item.items : [item]).slice(0, 25)
  const leadIndex = items.findIndex((entry) => {
    const { number, branch, repo } = record(entry)
    return item.number
      ? number === item.number
      : !number && !!item.branch && branch === item.branch && repo === item.repo
  })
  const { state, number } = facts(item)
  return {
    lead: { state, number },
    manual: item.manual === true,
    items: items.map(facts),
    ...(leadIndex > 0 && { leadIndex }),
  }
}
export async function updateProjectReview(service: GatewayHttp, q: Ops['projectReviewChange'][0]) {
  const { profile } = q
  if (q.kind === 'mark') {
    if (!identifier(q.id) || typeof q.closed !== 'boolean') throw Error('Choose a saved project chat.')
    const answer = await service({
      profile,
      path: root + 'pr-mark',
      method: 'PUT',
      body: { profile, id: q.id, closed: q.closed },
    })
    if (answer.ok !== true || answer.closed !== q.closed)
      throw Error('Refresh the chat to verify this change.')
    return
  }
  if (
    !q.project.startsWith('/') ||
    q.project === '/' ||
    !identifier(q.project) ||
    q.project.split('/').some((p) => p === '..' || p === '.')
  )
    throw Error('Choose a project folder.')
  if (q.kind !== 'link' && q.kind !== 'unlink') throw Error('Choose a repository action.')
  const { repository: current } = await reviewProject(service, { profile, kind: 'repo', project: q.project })
  if (JSON.stringify(current ?? null) !== JSON.stringify(q.before ?? null))
    throw Error('The link changed. Reopen the project to review it.')
  const path = root + 'pr-repos'
  if (q.kind === 'unlink') {
    if (!current) throw Error('This repository is no longer linked.')
    const result = await service({ profile, path, method: 'DELETE', query: { project: q.project } })
    if (result.ok !== true) throw Error('Refresh to verify the repository link.')
  } else {
    const target = (q.folder ?? q.project).trim().replace(/\/+$/, '')
    if (!folder(target)) throw Error('Enter an absolute repository folder on the gateway computer.')
    const name = publicRepository(q.publicRepo)
    if (name && !repoName.test(name))
      throw Error('Enter a GitHub owner and repository, such as owner/project.')
    const result = await service({
      profile,
      path,
      method: 'PUT',
      body: { path: target, project: q.project, public_repo: name || null },
    })
    if (record(result.repo).project !== q.project || repository(result.repo).path !== target)
      throw Error('Refresh to verify the repository link.')
  }
}

export async function mergedChats(http: GatewayHttp, { profile, ids }: Ops['mergedChats'][0]) {
  if (!Array.isArray(ids) || ids.length > 32 || ids.some((id) => !identifier(id)))
    throw Error('Choose up to 32 saved project chats.')
  if (!ids.length) return []
  const response = await http({
    profile,
    path: root + 'pr-status',
    method: 'POST',
    body: { sessions: ids.map((id) => ({ profile, id })) },
  })
  if (!Array.isArray(response.sessions)) throw Error('Pull request status is unavailable.')
  return response.sessions.flatMap((value) => {
    const row = record(value)
    return row.profile === profile &&
      typeof row.id === 'string' &&
      ids.includes(row.id) &&
      row.state === 'merged' &&
      !row.manual
      ? [row.id]
      : []
  })
}

const missingRoute = (error: unknown) => error instanceof GatewayHttpError && error.status === 404

// The mark of each chat listed on a coding project. A chat the add-on leaves out stays out of the answer.
export async function chatPulls(
  http: GatewayHttp,
  { profile, ids, fresh }: Ops['chatPulls'][0],
): Promise<Ops['chatPulls'][1]> {
  if (!Array.isArray(ids) || ids.length > 32 || ids.some((id) => !identifier(id)))
    throw Error('Choose up to 32 saved project chats.')
  if (!ids.length) return { supported: true, chats: {} }
  let response: Record<string, unknown>
  try {
    response = await http({
      profile,
      path: root + 'pr-status',
      method: 'POST',
      // Asking GitHub again is only for a few chats at a time.
      body: {
        sessions: ids.map((id) => ({ profile, id })),
        ...(fresh === true && ids.length <= 4 && { fresh: true }),
      },
    })
  } catch (error) {
    if (missingRoute(error)) return { supported: false }
    throw error
  }
  if (!Array.isArray(response.sessions)) throw Error('Pull request status is unavailable.')
  const wanted = new Set(ids)
  return {
    supported: true,
    chats: Object.fromEntries(
      response.sessions.flatMap((value) => {
        const row = record(value),
          id = string(row.id)
        return row.profile === profile && wanted.has(id) ? [[id, readPullStatus(row)]] : []
      }),
    ),
  }
}

async function linkedRepositories(http: GatewayHttp, profile: string) {
  try {
    const { repos } = await http({ profile, path: root + 'pr-repos' })
    return Array.isArray(repos) ? repos.map(record) : undefined
  } catch (error) {
    // An older gateway answers an unknown address with its own web page.
    if (missingRoute(error) || (error instanceof GatewayHttpError && error.message === unreadableResponse))
      return undefined
    throw error
  }
}
export async function projectRepository(
  http: GatewayHttp,
  { profile, project }: Ops['projectRepository'][0],
): Promise<Ops['projectRepository'][1]> {
  if (!identifier(project)) throw Error('Choose a project folder.')
  const repos = await linkedRepositories(http, profile)
  if (!repos) return { supported: false }
  const linked = string(repos.find((repo) => repo.project === project)?.path)
  return { supported: true, ...(linked && { linked }) }
}

// Turning on Coding project links the project's own folder, as the iPhone does. Nothing is linked twice.
export async function linkProjectFolder(
  http: GatewayHttp,
  { profile, project }: Ops['projectAutoLink'][0],
): Promise<Ops['projectAutoLink'][1]> {
  if (!folder(project)) throw Error('Choose a project folder.')
  const repos = await linkedRepositories(http, profile)
  if (!repos) return 'unsupported'
  if (repos.some((repo) => repo.project === project)) return 'linked'
  try {
    const result = await http({
      profile,
      path: root + 'pr-repos',
      method: 'PUT',
      body: { path: project, project, public_repo: null },
    })
    if (record(result.repo).project !== project) throw Error('Refresh to verify the repository link.')
    return 'linked'
  } catch (error) {
    if (error instanceof GatewayHttpError && error.status === 422) return 'notRepository'
    throw error
  }
}
