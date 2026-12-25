import { safeTerminalCommand } from './shared/modelFallback'
import { navigate } from './store'

// One reviewed command waiting for Terminal to open. It is never saved, is checked again here,
// and Terminal still asks before typing it. An unused one expires instead of surprising a later visit.
let waiting: { command: string; until: number } | undefined

export function openTerminalWith(command: string) {
  const safe = safeTerminalCommand(command)
  waiting = safe ? { command: safe, until: Date.now() + 60_000 } : undefined
  navigate('terminal')
}
export const waitingCommand = () => (waiting && waiting.until > Date.now() ? waiting.command : undefined)
export const clearWaitingCommand = () => {
  waiting = undefined
}
