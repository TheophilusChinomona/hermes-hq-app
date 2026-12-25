import { useState } from 'react'
import { gatewaySort, localSorts, shownSort } from '../shared/taskEdits'
import type { TaskPreferences } from '../shared/taskActions'

const key = 'hq.tasks.sort'
function saved() {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return typeof value === 'string' ? value : undefined
  } catch {
    return undefined
  }
}
function keep(value?: string) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
  } catch {
    /* The order still applies until Tasks closes. */
  }
}

// The order follows the person to every device through the gateway's Tasks
// settings. An order only this app offers, and any choice on a read-only
// gateway or an older add-on, is kept on this device.
export function useTaskSort(
  settings: TaskPreferences | undefined,
  readOnly: boolean,
  save: (before: TaskPreferences, sort: string) => Promise<boolean>,
) {
  const [local, setLocal] = useState(saved)
  const [saving, setSaving] = useState<string>()
  const sort = saving ?? shownSort(readOnly && local ? undefined : settings?.sort, local)
  async function choose(next: string) {
    if (next === sort || saving) return
    const remote = gatewaySort(next)
    const here = localSorts.includes(next) || readOnly || !settings?.sort
    if (!here && settings && remote && settings.sort !== remote) {
      setSaving(next)
      try {
        if (!(await save(settings, remote))) return
      } finally {
        setSaving(undefined)
      }
    }
    const value = here ? next : undefined
    keep(value)
    setLocal(value)
  }
  return [sort, choose] as const
}
