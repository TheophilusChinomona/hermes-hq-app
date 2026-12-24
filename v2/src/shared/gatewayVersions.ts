/** One saved Hermes gateway's version. Never holds an address, token or raw reply. */
export type GatewayVersion = {
  id: string
  version?: string
  /** The newer version, when the gateway names one. */
  target?: string
  available?: boolean
  canApply?: boolean
  problem?: string
}
export type GatewayVersionOps = {
  gatewayVersions: [{ refresh?: boolean }, GatewayVersion[]]
  gatewayMaintenance: [{ id: string }, void]
}
