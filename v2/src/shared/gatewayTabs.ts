import type { Workspace } from '../workspace'
import type { TabDestinationChange, WindowTab } from './windowTabs'

export const gatewayTabLabel = (title: unknown) =>
  typeof title === 'string' ? title.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512) : undefined

/** The empty gateway id identifies Local Hermes, as in gatewayUse. */
export type GatewayTabRoute = {
  gateway: string
  profile: string
  sid?: string
  page?: Workspace['page']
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
}

export type GatewayTabRequest =
  | Record<string, never>
  | { enabled: boolean }
  | { destination: TabDestinationChange }
  | (GatewayTabState & { revision: number; activationId?: string })

export type GatewaySelection = {
  profile: string
  sid?: string
  page?: Workspace['page']
  historyIndex?: number
  activationId?: string
}
