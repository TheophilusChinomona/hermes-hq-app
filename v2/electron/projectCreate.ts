import type { ProjectInfo } from '../vendor/hermes/gateway-contract.generated'
import { errorText, string } from '../src/shared/identity'
import { projectFolders } from '../src/shared/sessionProjects'
import { automaticFolder } from '../src/shared/projectFolder'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

type Request = <T>(
  profile: string,
  method: 'projects.list' | 'projects.create',
  params: Record<string, unknown>,
) => Promise<T>
const attempts = 5

// Several Bots can hold one project. After a partial failure, trying again must
// pass the ones already removed, here or on another device (5062), and a Bot
// that no longer exists (4064).
export async function deleteProject(id: unknown, request: (params: { id: string }) => Promise<unknown>) {
  if (typeof id !== 'string' || !id || id.length > 200) throw Error('Choose a saved project.')
  try {
    return await request({ id })
  } catch (error) {
    const { code } = (error ?? {}) as { code?: unknown }
    if (code === 5062 || code === 4064) return { ok: true }
    throw error
  }
}

// Another device may have removed the project since this list was read (5062). As on the iPhone, the new name then
// makes it again on the folder Hermes last listed for it. A Bot that no longer exists (4064) is passed over.
export async function renameProject(
  params: Record<string, unknown>,
  folder: string | undefined,
  request: (
    method: 'projects.update' | 'projects.create',
    params: Record<string, unknown>,
  ) => Promise<unknown>,
) {
  try {
    return await request('projects.update', params)
  } catch (error) {
    const { code } = (error ?? {}) as { code?: unknown }
    if (code === 4064) return { ok: true }
    const name = string(params.name).trim()
    if (code !== 5062 || !folder || !name || name.length > 96) throw error
    const description = string(params.description).trim()
    return request('projects.create', {
      name,
      ...(description && description.length <= 20000 && { description }),
      folders: [folder],
      use: false,
    })
  }
}

// The window may name only a folder from the file picker or one a Bot on this
// gateway has already saved as a project. It can never register another path.
export async function createProject(
  {
    profile,
    name,
    folder,
    description,
  }: { profile: string; name: string; folder?: string; description?: string },
  deps: { profiles: string[]; chosen: (path: string) => boolean; request: Request; service: GatewayHttp },
): Promise<ProjectInfo> {
  const title = typeof name === 'string' ? name.trim() : ''
  if (!deps.profiles.includes(profile)) throw Error('Choose an available Bot.')
  if (!title || title.length > 96) throw Error('Enter a project name of up to 96 characters.')
  if (description !== undefined && (typeof description !== 'string' || description.length > 20000))
    throw Error('Enter a shorter project description.')
  if (folder !== undefined && (typeof folder !== 'string' || !folder.trim() || folder.length > 4096))
    throw Error('Choose the project folder again.')
  if (folder && !deps.chosen(folder)) {
    const lists = await Promise.all(
      deps.profiles.map((id) =>
        deps.request<{ projects: ProjectInfo[] }>(id, 'projects.list', {}).catch(() => ({ projects: [] })),
      ),
    )
    const saved = lists.some((list) =>
      list.projects.some((item) => !item.archived && projectFolders(item).includes(folder)),
    )
    if (!saved) throw Error('Choose the project folder again.')
  }
  const create = async (path: string) => {
    const { project } = await deps.request<{ project?: ProjectInfo }>(profile, 'projects.create', {
      name: title,
      ...(description?.trim() ? { description: description.trim() } : {}),
      folders: [path],
      use: false,
    })
    if (!project?.id) throw Error('Hermes could not verify this project.')
    return project
  }
  if (folder) return create(folder)
  for (let attempt = 1; ; attempt++) {
    const path = automaticFolder(title, attempt)
    let made: Record<string, unknown>
    try {
      made = await deps.service({
        profile,
        method: 'POST',
        path: '/api/files/mkdir',
        includeDefaultProfile: true,
        body: { path },
      })
    } catch (error) {
      // A Hermes without this route answers 404. The way round it says more than that status does.
      const why = error instanceof GatewayHttpError && error.status === 404 ? '' : errorText(error).trim()
      throw Error(
        [
          'Couldn’t make the folder ' + path + '.',
          why && (/[.!?]$/.test(why) ? why : why + '.'),
          'Choose a folder to use instead.',
        ]
          .filter(Boolean)
          .join(' '),
      )
    }
    try {
      return await create(string(made.path) || path)
    } catch (error) {
      if (attempt >= attempts || !errorText(error).includes('already belongs to project')) throw error
    }
  }
}
