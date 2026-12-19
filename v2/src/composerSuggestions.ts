import type { Thread } from './shared/types'
import { gatewayScope } from './sessionReads'
import type { State } from './store'

export function suggestionScope(state: Pick<State, 'host' | 'gatewayTabs'>, key: string, t: Thread) {
  return JSON.stringify([
    gatewayScope(state.host, state.gatewayTabs?.id),
    key,
    t.profile,
    t.sid,
    t.cwd,
    t.draftProject?.id,
  ])
}

// One immutable revision per edit (including undo). Ordinary caret movements
// before the first possible trigger need neither parser nor a draft-sized key.
export function draftRevision(scope: string, text: string) {
  return { scope, slash: text.indexOf('/'), mention: text.indexOf('@') }
}
export type DraftRevision = ReturnType<typeof draftRevision>
