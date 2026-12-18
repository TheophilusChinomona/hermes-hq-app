export type GatewayBackupRequest = { profile: string } & (
  | { action: 'export' | 'import' | 'defaults' }
  | { action: 'discard'; token: string }
  | { action: 'apply'; token: string; confirmToolRemoval: boolean; acceptSensitive: boolean }
)
export type BackupChange = { field: string; before: string; after: string }
export type GatewayBackupReview = {
  token: string
  mode: 'import' | 'defaults'
  changes: BackupChange[]
  skipped: number
  removeTools: string[]
  sensitive: string[]
}
export type GatewayBackupResult = { review?: GatewayBackupReview; status?: string }
