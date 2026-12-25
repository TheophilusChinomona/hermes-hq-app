import { commitId, readCheckout, type Checkout } from '../src/shared/checkout'
import type { GatewayHttp } from './gatewayHttp'

/** The branch and changes of a saved project's folder. The caller has checked that the project is this Bot's. */
export async function projectCheckout(
  http: GatewayHttp,
  { profile, project }: { profile: string; project: string },
): Promise<Checkout | undefined> {
  const read = (path: string, query: Record<string, string>) =>
    http({ profile, path, query: { path: project, ...query }, includeDefaultProfile: true })
  const status = readCheckout(await read('/api/git/status', {}))
  if (!status) return undefined
  // The branch still shows when its commit cannot be read.
  const sha = await read('/api/git/review/rev-parse', {
    ref: status.detached ? 'HEAD' : 'refs/heads/' + status.branch,
  }).then(
    (answer) => commitId(answer.sha),
    () => undefined,
  )
  return { ...status, ...(sha && { sha }) }
}
