import type { SharedPage } from '../workspace'
import type { RosterView } from './rosterView'
import type { TabDestinationChange, WindowTab } from './windowTabs'

export const gatewayTabLabel = (title: unknown) =>
  typeof title === 'string' ? title.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512) : undefined

/** The empty gateway id identifies Local Hermes, as in gatewayUse. */
export type GatewayTabRoute = {
  gateway: string
  profile: string
  sid?: string
  page?: SharedPage
  title?: string
}

export type GatewayTabState = {
  tabs: WindowTab[]
  history: GatewayTabRoute[]
  index: number
}

export type GatewayTabSnapshot = GatewayTabState & {
  id: string
  focusedId?: string
  gateways: { id: string; name: string }[]
  enabled: boolean
  available: boolean
  revision: number
  conflict?: boolean
  activationId?: string
  /** Undefined until a window shares its own choices. */
  view?: RosterView
}

export type GatewayTabRequest =
  | Record<string, never>
  | { enabled: boolean }
  | { destination: TabDestinationChange }
  /** `seed` offers this window's choices only when nothing is shared yet. */
  | { view: RosterView; seed?: boolean }
  | (GatewayTabState & { revision: number; activationId?: string })

export type GatewaySelection = {
  profile: string
  sid?: string
  page?: SharedPage
  historyIndex?: number
  activationId?: string
  /** Shows the Bot's chat list instead of opening its chat. */
  directory?: true
}
