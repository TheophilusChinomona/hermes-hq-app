import type { Thread } from './types'

// The portrait is decorative. Never put tool arguments, request details or
// message text into a label, image or persistent appearance preference.
export type FaceActivity =
  | 'thinking'
  | 'reading'
  | 'searching'
  | 'running'
  | 'writing'
  | 'browsing'
  | 'messaging'
  | 'creating'
  | 'replying'
  | 'asking'
  | 'success'
  | 'failure'

export function toolActivity(name: string): FaceActivity {
  if (/^(?:browser_|computer_|desktop_|screen_)/.test(name)) return 'browsing'
  if (/(?:^|_)(?:search|find|grep|lookup)(?:_|$)/.test(name)) return 'searching'
  if (
    /^(?:read_|list_|web_extract|vision_analyze|video_analyze|skill_view|skills_list|memory_read|recall)/.test(
      name,
    )
  )
    return 'reading'
  if (/^(?:message_|send_|email_|mail_|slack_|telegram_|draft_message|phone_call)/.test(name))
    return 'messaging'
  if (/^(?:image_|video_|generate_|text_to_speech|music_|design_|create_)/.test(name)) return 'creating'
  if (/^(?:write_|edit_|apply_patch|patch|replace_|append_|todo|memory|save_)/.test(name)) return 'writing'
  return 'running'
}

export function faceActivity(t: Thread | undefined, now = Date.now()): FaceActivity | undefined {
  if (!t || t.loading || t.cachedAt) return
  if (t.error) return 'failure'
  if (t.prompts.length || t.groupActions?.length) return 'asking'
  if (t.running || t.submitting) {
    const active = t.rows.findLast((m) => m.pending && (m.role === 'assistant' || m.role === 'tool'))
    if (active?.role === 'tool') return toolActivity(active.name ?? '')
    return active?.text && !active.commentary ? 'replying' : 'thinking'
  }
  if (t.faceResult && t.faceResult.until > now) return t.faceResult.state
}
