import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { HermesUpdateAnswer, HermesUpdateRequest } from './shared/hermesUpdate'
import { errorText } from './shared/identity'
import { toast } from './store'

// Update runs live in the main process. A window mirrors them and remembers only which sheet it shows.
type View = HermesUpdateAnswer & { shown?: string }
let view: View = { runs: [], versions: {} }
let started = false
const listeners = new Set<() => void>()
function put(change: Partial<View>) {
  view = { ...view, ...change }
  for (const listener of listeners) listener()
}
export async function callUpdates(q: HermesUpdateRequest) {
  put(await window.hq.call('hermesUpdate', q))
}
function connect() {
  if (started || !window.hq) return
  started = true
  window.hq.listen((event) => {
    if (event.kind !== 'hermesUpdates') return
    put(event.answer)
    if (event.show !== undefined) showUpdate(event.show)
  })
  void callUpdates({ action: 'list' }).catch(() => {})
}
function subscribe(listener: () => void) {
  connect()
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useHermesUpdates = () => useSyncExternalStore(subscribe, () => view)

/** Opens the sheet of a run under way, or one that ended and still has its sheet. */
export function showUpdate(gateway: string) {
  if (!view.runs.some((run) => run.gateway === gateway)) return false
  put({ shown: gateway })
  void callUpdates({ action: 'show', gateway }).catch(() => {})
  return true
}
/** Update Hermes on this gateway. A run under way, or ended and not seen, comes back instead. */
export async function openUpdate(gateway: string) {
  connect()
  if (view.runs.some((run) => run.gateway === gateway)) return void showUpdate(gateway)
  put({ shown: gateway })
  try {
    await callUpdates({ action: 'check', gateway })
  } catch (error) {
    put({ shown: undefined })
    toast(errorText(error))
  }
}
export function hideUpdate() {
  const gateway = view.shown
  put({ shown: undefined })
  if (gateway !== undefined) void callUpdates({ action: 'hide', gateway }).catch(() => {})
}
/** Reads each gateway's Hermes version and update again whenever a list of gateways is opened. */
export function useGatewayVersions(gateways: string[]) {
  const ids = JSON.stringify(gateways)
  const [checking, wait] = useState(false)
  const read = useCallback(async () => {
    const wanted: string[] = JSON.parse(ids)
    if (wanted.length && !window.hq?.utility) await callUpdates({ action: 'versions', gateways: wanted })
  }, [ids])
  useEffect(() => void read().catch(() => {}), [read])
  return {
    ...useHermesUpdates(),
    checking,
    check: () => {
      wait(true)
      void read()
        .catch(toast)
        .finally(() => wait(false))
    },
  }
}
