import { create } from 'zustand'
import { gatewayScope } from './sessionReads'
import { get, modal, useHQ, type State } from './store'

// Window memory only. Never sync search text or copy it into chat history.
type Position = { owner: string; query: string; key: string }
let last: Position | undefined
export const useSearchBack = create(() => false)
let unsubscribe: (() => void) | undefined

function location(s: State) {
  return JSON.stringify([gatewayScope(s.host, s.gatewayTabs?.id), s.modal, s.target, s.key,
    s.workspace?.page, s.workspace?.profile, s.manage, s.browserOpen, s.gatewayOpen])
}

export function previousSearch(owner: string) {
  return last?.owner === owner ? last : undefined
}

export function clearSearch() {
  last = undefined
  forgetDestination()
}

function forgetDestination() {
  unsubscribe?.()
  unsubscribe = undefined
  useSearchBack.setState(false)
}

export function openSearchHit(position: Position, action: () => void, remember = true) {
  forgetDestination()
  last = position.query ? position : undefined
  action()
  const state = get()
  if (!remember || !last || state.modal === 'search' || state.discardWork || state.gatewayOpen) return
  const destination = location(state)
  useSearchBack.setState(true)
  unsubscribe = useHQ.subscribe((next, old) => {
    if (next.host === old.host && next.gatewayTabs === old.gatewayTabs && next.modal === old.modal &&
        next.target === old.target && next.key === old.key && next.workspace === old.workspace &&
        next.manage === old.manage && next.browserOpen === old.browserOpen && next.gatewayOpen === old.gatewayOpen) return
    if (destination !== location(next)) forgetDestination()
  })
}

export function canReturnToSearch() {
  return useSearchBack.getState()
}

export function returnToSearch() {
  forgetDestination()
  modal('search')
}
