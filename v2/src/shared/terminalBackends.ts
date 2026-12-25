import { fill } from './modelFallback'
import { uiText } from './localization'

export type TerminalBackend = {
  name: string
  label: string
  description: string
  active: boolean
  status: string
  detail: string
}

export const backendWord = ({ status }: TerminalBackend) =>
  uiText(status === 'ready' ? 'Ready' : status === 'unavailable' ? 'Unavailable' : 'Needs setup')

/** What picking a backend that isn't set up does, in the gateway's own words first. */
export const backendWarning = ({ detail }: TerminalBackend) =>
  (detail || uiText('This backend isn’t set up yet.')) +
  ' ' +
  uiText('Chats that start after this change will have no terminal or file tools until setup is finished.')

export const backendSaved = ({ name, label }: TerminalBackend) =>
  name === 'local'
    ? uiText('Terminal commands now run locally. Applies to new chats.')
    : fill('Terminal commands now run via %@. Applies to new chats.', label)

/** The way back when the chosen backend can't run anything. */
export function localFallback(list: TerminalBackend[]) {
  const active = list.find((b) => b.active)
  return active && active.status !== 'ready' && active.name !== 'local'
    ? list.find((b) => b.name === 'local')
    : undefined
}
