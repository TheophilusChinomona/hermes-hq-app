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
  time: number
  pinned: boolean
  running: boolean
  writable: boolean
  deletable: boolean
}
export type SessionList = {rows: SessionOffer[]; unavailable: string[]; partial: boolean}
export type OfferedSessionRequest = {action:'open' | SessionCommand; ticket:string}
export type SessionRequest = {action:'list'; pages: number} | {action:'close'} | OfferedSessionRequest
