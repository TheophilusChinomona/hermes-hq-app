import { authorizationPage } from '../authorizationPage'
import { at, label, parts, rows, text, type Data } from './fields'
import { resolveFrame } from './frames'
import { row, screen, type Page } from './page'
import { decoded, picture, save } from './transfers'

const method = 'artifacts.download'
const validAgentId = (id: string) =>
  /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) && !Object.hasOwn(Object.prototype, id)
export type Scope = { sessionKey?: string; runId?: string; agentId?: string }
function scoped(input: Scope) {
  if (!input.sessionKey && !input.runId) throw Error('Choose a session or run first.')
  const agentId = input.agentId?.trim()
  if (agentId && !validAgentId(agentId))
    throw Error('Enter a valid agent ID (up to 64 letters, numbers, hyphens or underscores).')
  return {
    ...(input.sessionKey ? { sessionKey: input.sessionKey } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    ...(agentId ? { agentId } : {}),
  }
}
function artifact(p: Page, scope: Scope, d: Data) {
  const artifactId = label(d, 'artifactId', 'id')
  const title = label(d, 'title', 'filename', 'name') || artifactId
  const filename = text(d.filename) || title
  const isImage = d.type === 'image' || text(d.mimeType).startsWith('image/')
  const mismatch = Object.entries(scope).some(([k, v]) => v && d[k] && v !== d[k])
  const available = !!artifactId && !mismatch && at(d, 'download', 'mode') !== 'unsupported'
  const params = {
    ...scoped({
      sessionKey: text(d.sessionKey) || scope.sessionKey,
      runId: text(d.runId) || scope.runId,
      agentId: text(d.agentId) || scope.agentId,
    }),
    artifactId,
  }
  function action(image: boolean) {
    const name = image ? 'View picture' : 'Save file'
    if (!available || (image ? !isImage || !p.host.picture : !p.host.save)) return
    const use = (page: Page, buffer: Buffer) =>
      image ? picture(page, title, buffer) : save(page, filename, buffer)
    return p.edit(
      name,
      method,
      [],
      parts(name, title, scope.sessionKey, scope.runId),
      async () => {
        const response = await p.call(method, params, 'write', 30000)
        if (response.artifactId && response.artifactId !== artifactId)
          throw Error('The requested file changed. Refresh the list.')
        if (response.data) return use(p, decoded(response.data))
        if (!response.url || !p.host.download || !p.host.gateway)
          throw Error('No downloadable content was returned.')
        const same = resolveFrame(p.host.gateway(), response.url)
        if (same) return use(p, await p.host.download(same.href, p.signal))
        const remote = authorizationPage(response.url)
        return {
          notice: 'This file is hosted outside your gateway.',
          next: screen('External download', (page) => {
            page.group('Download', [
              row(
                title,
                remote.host,
                page.edit(
                  name,
                  method,
                  [],
                  'Download from ' + remote.host + ' without gateway credentials.',
                  async () => ({
                    notice: await use(page, await page.host.download!(remote.url, page.signal)),
                    next: 'back',
                  }),
                  { grant: 'write' },
                ),
              ),
            ])
          }),
        }
      },
      { grant: 'write' },
    )
  }
  return row(
    title,
    parts(
      d.type,
      d.mimeType,
      d.sizeBytes ? text(d.sizeBytes) + ' bytes' : '',
      !available ? 'Download unavailable' : '',
    ),
    action(true),
    action(false),
  )
}
export function artifacts(input: Scope, images = false, cursor = '') {
  const scope = scoped(input)
  return screen(images ? 'Session pictures' : 'Artifacts', async (p) => {
    const data = await p.call('artifacts.list', {
      ...scope,
      ...(images ? { type: 'image', limit: 4, ...(cursor ? { cursor } : {}) } : {}),
    })
    const list = rows(data.artifacts)
    const next = text(data.nextCursor)
    p.group(
      parts(scope.sessionKey, scope.runId),
      list.length ? list.map((d) => artifact(p, scope, d)) : [row('No artifacts found')],
    )
    if (images && next && next !== cursor && list.length)
      p.group('Continue', [row('Older pictures', '', p.link('Older pictures', artifacts(scope, true, next)))])
  })
}
