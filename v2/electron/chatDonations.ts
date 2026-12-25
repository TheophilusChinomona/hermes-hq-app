import type { NativeImage } from 'electron'
import type { MacBridge } from './macAccess'
import { notificationPreview } from '../src/shared/notificationPreview'
import type { Notice } from '../src/shared/notifications'

export type DonatedChat = { scope: string; profile: string; sid: string; generation: string }
const text = (value: unknown, max: number) =>
  typeof value === 'string' ? notificationPreview(value, max).trim() : ''

/** A title that says nothing about the chat, by the iPhone's rule. */
const generic = [
  '',
  'bot chat',
  'new chat',
  'new session',
  'new conversation',
  'untitled',
  'untitled chat',
  'untitled session',
  'chat',
]
const genericChat = (title: string) => generic.includes(title.toLowerCase())

/** What macOS keeps for a chat: enough to open it again, and never a message. */
export function donatedId({ scope, profile, sid, generation }: DonatedChat) {
  return (
    scope.slice(0, 32) + '.' + Buffer.from(JSON.stringify([profile, sid, generation])).toString('base64url')
  )
}
/** Anything that isn't one of ours, or no longer fits, opens nothing. */
export function donatedChat(id: unknown): DonatedChat | undefined {
  const parts =
    typeof id === 'string' && id.length <= 2048 ? /^([0-9a-f]{32})\.([A-Za-z0-9_-]+)$/.exec(id) : null
  if (!parts) return
  try {
    const value: unknown = JSON.parse(Buffer.from(parts[2], 'base64url').toString('utf8'))
    if (
      !Array.isArray(value) ||
      value.length !== 3 ||
      value.some((item) => typeof item !== 'string' || item.length > 512)
    )
      return
    const [profile, sid, generation] = value as string[]
    return profile && sid ? { scope: parts[1], profile, sid, generation } : undefined
  } catch {
    return
  }
}

/**
 * Tells macOS about a chat that just alerted, as the iPhone does, so Siri and suggestions learn who you talk to.
 * The Bot's name, its face and the chat's name go along. The message never does.
 */
export class ChatDonations {
  constructor(private bridge: () => MacBridge | undefined) {}
  donate(
    notice: Notice,
    scope: string,
    sender: string,
    generation: string,
    face?: Pick<NativeImage, 'toPNG'>,
  ) {
    const sid = notice.chat || notice.sid
    const name = text(sender, 160)
    if (
      notice.test ||
      notice.task ||
      notice.delivery ||
      notice.mail ||
      !sid ||
      !name ||
      !/^[0-9a-f]{32}/.test(scope)
    )
      return
    const place = text(notice.place, 160)
    void this.bridge()?.({
      action: 'donate',
      sender: name,
      handle: notice.profile,
      chat: place === name || genericChat(place) ? '' : place,
      group: scope.slice(0, 32),
      conversation: donatedId({ scope, profile: notice.profile, sid, generation }),
      ...(face && { face: face.toPNG().toString('base64') }),
    }).catch(() => {}) // The alert is what matters. macOS may decline to learn from it.
  }
  /** A gateway that was removed, or signed out of, leaves nothing behind. */
  forget(scope: string) {
    void this.bridge()?.({ action: 'forgetChats', group: scope.slice(0, 32) }).catch(() => {})
  }
}
