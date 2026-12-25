import type {ClawFacts, ClawGroupName} from './clawSessionList'
import type {LinkedBot} from './linkedBots'
import type {CanonicalSessionListRow} from '../../vendor/hermes/gateway-contract.generated'

export type SessionCommand = 'pin' | 'unpin' | 'rename' | 'archive' | 'delete'
export type SessionDispatch = {action: SessionCommand; profile: string; row: CanonicalSessionListRow}
export type SessionOffer = {
  ticket: string
  gateway: string
  bot: Pick<LinkedBot, 'profile' | 'name' | 'face'>
  sid: string
  title: string
  // The latest words of the chat, as its own gateway's list shows them.
  preview?: string
  time: number
  pinned: boolean
  running: boolean
  // It has a question or an approval for you.
  waiting?: boolean
  writable: boolean
  deletable: boolean
  // Where an OpenClaw gateway keeps this chat in its own list.
  claw?: ClawFacts
}
export type SessionList = {rows: SessionOffer[]; unavailable: string[]; partial: boolean
  // The session groups of each OpenClaw gateway listed here.
  claw?: Record<string, ClawGroupName[]>}
export type OfferedSessionRequest = {action:'open' | SessionCommand; ticket:string}
export type SessionRequest = {action:'list'; pages: number} | {action:'close'} | OfferedSessionRequest
