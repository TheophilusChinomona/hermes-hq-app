export type ReminderCandidate = {
  key: string
  list: string
  title: string
  notes: string
  due?: string
  repeat?: string
  shortened: boolean
}
export type ReminderPreview = {
  ticket: string
  items: ReminderCandidate[]
  duplicates: number
  offset: number
  total: number
  more?: number
}
export type ReminderInput = { profile: string } & (
  | { action: 'preview'; offset?: number }
  | { action: 'discard'; ticket: string }
  | { action: 'import'; ticket: string; keys: string[] }
  | { action: 'privacy' }
)
export type ReminderOutput = { preview?: ReminderPreview; added?: number }
export type MacTaskOps = { macTasks: [ReminderInput, ReminderOutput] }
