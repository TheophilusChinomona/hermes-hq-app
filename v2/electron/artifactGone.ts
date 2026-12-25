import type { ArtifactRef } from '../src/shared/artifacts'
import { GatewayHttpError } from './gatewayHttp'

/** The file itself is gone or can't be placed. A gateway that is away, or a refusal, is not that. */
export function missingFile(error: unknown) {
  if (error instanceof GatewayHttpError) return error.status === 404 || error.status === 400
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

/** Asked after a file from Files wouldn't open. `find` applies the same checks as opening it. */
export async function artifactGone(ref: ArtifactRef, find: (ref: ArtifactRef) => Promise<unknown>) {
  if (typeof ref?.profile !== 'string' || typeof ref.sid !== 'string' || typeof ref.path !== 'string')
    return false
  try {
    await find({ profile: ref.profile, sid: ref.sid, path: ref.path })
    return false
  } catch (error) {
    return missingFile(error)
  }
}
