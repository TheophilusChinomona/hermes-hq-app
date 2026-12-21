export type SideScope = { profile: string; sid: string }
export type SideRequest = SideScope & SideAction
export type SideAction =
  | { action: 'history' }
  | { action: 'ask'; question: string; selection?: string }
  | { action: 'retry'; id: string }
  | { action: 'clear'; revision: string }
export type SideTurn = {
  id: string
  question: string
  answer?: string
  selection?: string
  at?: number
  error?: string
}
export type SideState = {
  turns: SideTurn[]
  revision: string
  canAsk: boolean
  canClear: boolean
  notice?: string
}
export type SideOps = { clawSide: [SideRequest, SideState] }
export const sideLimit = 400
export const selectionLimit = 16000
export function sideSelection(value: string) {
  return value
    .trim()
    .slice(0, selectionLimit)
    .replace(/[\ud800-\udbff]$/, '')
}
export const sideCommand = (text: string) => /^\/(?:side|btw)(?:\s+([\s\S]+))?$/i.exec(text.trim())
