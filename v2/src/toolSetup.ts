import { useSyncExternalStore } from 'react'
import { errorText } from './shared/identity'
import { uiText } from './shared/localization'
import { get } from './store'

/* A one-time install runs on the gateway for minutes. Its progress lives outside the dialog,
   so closing and reopening the toolset still shows where it is. */
export type SetupJob = { state: 'running' | 'done' | 'failed'; line: string; error?: string }
type Target = { profile: string; name: string; provider: string; setup: string }
const jobs = new Map<string, SetupJob>()
const listeners = new Set<() => void>()
const keyOf = (q: Target) =>
  JSON.stringify([get().host?.gatewayId, get().host?.pluginAccountScope, q.profile, q.name, q.setup])
const put = (key: string, job: SetupJob) => {
  jobs.set(key, job)
  for (const notify of listeners) notify()
}
const subscribe = (notify: () => void) => {
  listeners.add(notify)
  return () => void listeners.delete(notify)
}
export const useToolSetup = (q: Target) => useSyncExternalStore(subscribe, () => jobs.get(keyOf(q)))

export async function runToolSetup(q: Target) {
  const key = keyOf(q)
  if (jobs.get(key)?.state === 'running') return
  put(key, { state: 'running', line: '' })
  try {
    const { ticket } = await window.hq.call('startToolSetup', {
      profile: q.profile,
      name: q.name,
      provider: q.provider,
      setup: q.setup,
    })
    for (const end = Date.now() + 600_000; ;) {
      const status = await window.hq.call('toolSetupStatus', { profile: q.profile, ticket })
      if (!status.running) return put(key, { state: status.done ? 'done' : 'failed', line: status.line })
      put(key, { state: 'running', line: status.line })
      if (Date.now() >= end)
        throw Error(uiText('The setup is taking too long. Check the computer running Hermes.'))
      await new Promise((next) => setTimeout(next, 1200))
    }
  } catch (e) {
    put(key, { state: 'failed', line: '', error: uiText(errorText(e)) })
  }
}
