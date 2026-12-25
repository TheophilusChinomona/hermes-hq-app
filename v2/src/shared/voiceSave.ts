import type { Thread } from './types'

/** A saved conversation is an ordinary message. Hermes queues it behind a running reply, OpenClaw needs an idle chat. */
export function voiceSaveState(
  t: Thread | undefined,
  at: { online: boolean; claw: boolean; readOnly: boolean; sid?: string },
): 'ready' | 'wait' | 'gone' {
  if (at.readOnly || t?.readonly || t?.archived) return 'gone'
  if (!t || !at.online || t.loading || t.submitting || t.error || t.cachedAt || t.branch || t.compacting)
    return 'wait'
  if (at.sid && t.sid !== at.sid) return 'wait'
  if (t.requested && !t.sid) return 'wait'
  if (at.claw && (t.running || t.queued.length || t.prompts.length)) return 'wait'
  return 'ready'
}
