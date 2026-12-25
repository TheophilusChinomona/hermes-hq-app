import type { LiveAction, LiveView } from '../../shared/clawLive'

export type SurfaceProps = { page: string; profile: string; view: LiveView }
export const command = ({ page, profile }: SurfaceProps, input: LiveAction, shell?: string) =>
  window.hq.call('clawLive', { page, profile, input, ...(shell === undefined ? {} : { shell }) })
