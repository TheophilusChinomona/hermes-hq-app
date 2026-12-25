import type { BrowserActivity } from './browserActivity'
import type { DesktopEvent } from './types'
import { uiText } from './localization'
import { notificationPreview } from './notificationPreview'
import { alertsOn, type Notice, type NotificationPrefs } from './notifications'

/** A browser that waits for the person, told once for each thing it asks. */
export class BrowserAsks {
  private seen = new Map<string, string>()
  /** The asks that were not told yet, the newest last, and the ones that are over. */
  read(rows: readonly BrowserActivity[]) {
    const fresh: BrowserActivity[] = [],
      over: BrowserActivity[] = []
    for (const row of rows) {
      const ask = row.control === 'bot' ? row.ask : undefined
      const old = this.seen.get(row.id)
      if (ask && ask !== old) fresh.push(row)
      if (!ask && old !== undefined) over.push(row)
      if (ask) this.seen.set(row.id, ask)
      else this.seen.delete(row.id)
    }
    // The list also empties while it reconnects, so a browser that left it stays known.
    while (this.seen.size > 256) this.seen.delete(this.seen.keys().next().value!)
    return { asks: fresh.sort((a, b) => a.agentAt - b.agentAt), over }
  }
  forget() {
    this.seen.clear()
  }
}
export const browserEvent = (id: string) => 'browser:' + id
export function browserNotice(
  row: BrowserActivity,
  name: string,
  prefs: NotificationPrefs,
): Notice | undefined {
  if (!alertsOn(prefs, row.profile, 'questions')) return
  return {
    profile: row.profile,
    category: 'questions',
    eventId: browserEvent(row.id),
    occurrence: row.ask,
    open: 'browser',
    title: notificationPreview(name, 160),
    detail: uiText('Needs you in its browser'),
  }
}

type Asked = Extract<DesktopEvent, { kind: 'callAsked' }>
export const callEvent = (id: string) => 'call:' + id
export function callNotice(
  { profile, sid, call, question }: Asked,
  prefs: NotificationPrefs,
): Notice | undefined {
  if (!question || !alertsOn(prefs, profile, 'questions')) return
  return {
    profile,
    sid,
    category: 'questions',
    eventId: callEvent(call),
    occurrence: question.id,
    open: 'call',
    item: call,
    title: uiText('Phone Call'),
    detail: prefs.showBody
      ? uiText('The assistant on your call asks: %@').replace('%@', () => notificationPreview(question.text))
      : uiText('The assistant on your call needs your answer.'),
  }
}

/** The end of an update belongs to the gateway, so no bot's mute applies to it. */
export function updateNotice(
  { title, detail, gateway, at }: { title: string; detail: string; gateway?: string; at?: number },
  prefs: NotificationPrefs,
): Notice | undefined {
  if (!prefs.notifications || prefs.disabledAlerts?.includes('work')) return
  return {
    profile: 'default',
    category: 'work',
    eventId: 'hermes-update' + (gateway ? ':' + gateway : ''),
    occurrence: at ? String(at) : undefined,
    open: 'update',
    item: gateway || undefined,
    title,
    detail,
  }
}
