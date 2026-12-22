import type { TaskList } from './tasks'

export type TaskSourceRow = { token: string; id: string; name: string }
export type TaskSourceSnapshot =
  | { state: 'online'; list: TaskList }
  | { state: 'offline' | 'unavailable' | 'disabled' | 'denied' | 'addon' | 'busy' | 'unsupported'; list?: never }
export type CombinedTaskOps = {
  combinedTaskClose: [undefined, void]
  combinedTaskSources: [undefined, TaskSourceRow[]]
  combinedTaskRead: [{ token: string }, TaskSourceSnapshot]
  combinedTaskOpen: [{ token: string; id: string; rev: number }, void]
}
