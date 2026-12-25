import { create } from 'zustand'
import type { ArtifactRef } from './shared/artifacts'

// Files that turned out to be gone when they were opened or drawn. Kept while the window is
// open, as on iPhone. Refreshing the list looks again.
export const useGone = create<{ gone: ReadonlySet<string> }>(() => ({ gone: new Set() }))

export function markGone(identity: string) {
  const { gone } = useGone.getState()
  if (!gone.has(identity)) useGone.setState({ gone: new Set([...gone, identity]) })
}
export function markFound(identity: string) {
  const { gone } = useGone.getState()
  if (gone.has(identity)) useGone.setState({ gone: new Set([...gone].filter((id) => id !== identity)) })
}
export const forgetGone = () => {
  if (useGone.getState().gone.size) useGone.setState({ gone: new Set() })
}

/** After a file wouldn't open: is it gone, or is the gateway just away? */
export async function checkGone(identity: string, ref: ArtifactRef) {
  if (await window.hq.call('artifactGone', ref).catch(() => false)) markGone(identity)
}
