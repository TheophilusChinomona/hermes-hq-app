// The strings here are exact wire formats. A quoted tag or a similar-looking guide is ordinary prose.
export const decisionGuidance = 'Decide routine details yourself. For a material decision, ask here before acting or delegating. Immediately before each clarify call, after any work tools, write a visible plain-text paragraph in chat (at least 40 characters) describing what you found or propose, why it matters and what each option changes. Then use clarify with only the short question in each question field and the options in choices, recommended first. Group independent questions. If clarify is unavailable, ask in chat. After a skip or a request for context, respond in chat without another card this turn.'
export const autoTag = '[Hermes HQ Auto]'
export const desktopGuide = autoTag + '\n[Use this guidance only on messages with the Auto tag. Follow the user’s directions and your existing rules. Answer brief questions here. For independent longer tasks, use delegate_task with background delivery when available. After confirmed dispatch, acknowledge and leave the chat free, without polling. Keep approvals and unrelated questions here. To change or stop an existing task, identify the right helper before steering or stopping it. '+decisionGuidance+' Report only verified actions and results. Check the latest request before delivering work. Verify files can be accessed from this chat and provide each on a new line as MEDIA: followed by its absolute path.]'

const phoneGuides = [
  "[Apply this guidance only to requests tagged [Hermes HQ Auto], including this one. For untagged requests, follow the agent's normal behavior. Respect the user's instructions and this agent's rules. Answer quick questions directly. For longer independent work, if delegate_task offers background delivery, call it with the goal and constraints. Once dispatch is confirmed, acknowledge briefly and end the turn without polling. Keep approvals in this chat. Answer unrelated questions while work continues. For a correction or stop, list helpers and steer or stop the matching subagent_id. Decide routine details yourself. For a material decision, ask here before acting or delegating. Immediately before each clarify call, after any work tools, write a visible plain-text paragraph in chat (at least 40 characters) describing what you found or propose, why it matters and what each option changes. Then use clarify with only the short question in each question field and the options in choices, recommended first. Group independent questions. If clarify is unavailable, ask in chat. After a skip or a request for context, respond in chat without another card this turn. Use real tool calls and report changes only after confirmation. Check results against the latest instructions. When returning a requested file, verify it is accessible from this chat and send MEDIA: followed by its actual absolute path on a separate line.]",
  "[Apply this guidance only to requests tagged [Hermes HQ Auto], including this one. For untagged requests, follow the agent's normal behavior. Respect the user's instructions and this agent's rules. Answer quick questions directly. For longer independent work, if delegate_task offers background delivery, call it with the goal and constraints. Once dispatch is confirmed, acknowledge briefly and end the turn without polling. Keep approvals in this chat. Answer unrelated questions while work continues. For a correction or stop, list helpers and steer or stop the matching subagent_id. Ask if unclear. Use real tool calls and report changes only after confirmation. Check results against the latest instructions. When returning a requested file, verify it is accessible from this chat and send MEDIA: followed by its actual absolute path on a separate line.]",
  "[Apply this guidance only to requests tagged [Hermes HQ Auto], including this one. For untagged requests, follow the agent's normal behavior. Respect the user's instructions and this agent's rules. Answer quick questions directly. For longer independent work, if delegate_task offers background delivery, call it with the goal and constraints. Once dispatch is confirmed, acknowledge briefly and end the turn without polling. Keep approvals in this chat. Answer unrelated questions while work continues. For a correction or stop, list helpers and steer or stop the matching subagent_id. Ask if unclear. Use real tool calls and report changes only after confirmation. Check results against the latest instructions.]",
]
const guides = [...phoneGuides.map(line => autoTag + '\n' + line), desktopGuide, autoTag]
const submission = /^hq-local-user-(?:[0-9]{1,20}-[0-9]{1,10}|queued-(?:inline-(?:auto-)?|auto-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
const owner = /^[0-9a-f]{8}-[0-9a-f]{4}-[45][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export type UserContext = {
  firstThreadPage?: boolean
  submitted?: (id: string, text: string) => boolean
}

export function userText(text: string, meta: Record<string, unknown>, context?: UserContext) {
  if (text.startsWith(autoTag)) {
    const id = meta.submission_id ?? meta.input_id
    const trusted = typeof id === 'string' && submission.test(id) &&
      typeof meta.gateway_input_owner === 'string' && owner.test(meta.gateway_input_owner)
    for (const guide of guides) {
      if (!text.startsWith(guide + '\n\n')) continue
      const body = text.slice(guide.length + 2)
      const typed = meta.typed_ask
      // Only use the older phone admission format when the original is missing.
      if (body && ((typed == null && trusted && guide !== autoTag && guide !== desktopGuide) ||
          (typeof typed === 'string' && typed && (body === typed || body.startsWith(typed + '\n'))) ||
          (typeof id === 'string' && context?.submitted?.(id, text)))) text = body
      break
    }
  }
  return context?.firstThreadPage ? threadCaption(text) : text
}

const header = 'Earlier main-chat context (not a new request):\n'
const legacy = '<thread-context>\n' + header
const closing = '\n</thread-context>\n\n'
const endNote = /(?:^|\n)(?:\(This is a side thread of the main chat above: here I answer only what is asked in this thread\.\)|\(I am still working on that in the main chat\. This is a side thread of the same chat: here I answer only what is asked in this thread, and I leave that job to the main chat\.\)|\(The main chat is currently busy with [^\n]+\. This is a side thread of the same chat: here I answer only what is asked in this thread, and I leave that job to the main chat\.\))(?: \[thread anchor: row \d+\])?$/

// A list preview can end before the closing marker. Do not quote the parent chat.
export function containsThreadHistory(text: string) {
  return text.includes(header.trimEnd()) || /<thread-context(?:>| v=2 nonce=)/.test(text)
}

// Consume just one complete seed on the first user row of a known thread.
// A partial page cannot establish which user row opened the thread.
export function threadCaption(text: string) {
  if (!text.startsWith('<thread-context')) return text
  if (text.startsWith(legacy)) {
    let found = -1
    for (let i = text.indexOf(closing, legacy.length); i >= 0 && i < 100_000; i = text.indexOf(closing, i + closing.length)) {
      const history = text.slice(legacy.length, i)
      if (!history.startsWith('user:\n') || !endNote.test(history)) continue
      const roles = [...history.matchAll(/(?:^|\n\n)(user|assistant):\n/g)]
      if (roles.length < 2 || roles.length > 26 || roles.length % 2 ||
          roles.some((role, j) => role[1] !== (j % 2 ? 'assistant' : 'user'))) continue
      if (found >= 0) return text
      found = i + closing.length
    }
    return found < 0 ? text : text.slice(found)
  }
  const open = /^<thread-context v=2 nonce=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}) bytes=([1-9]\d{0,6})>\n/.exec(text)
  if (!open) return text
  const close = '\n</thread-context nonce=' + open[1] + '>\n\n'
  const end = text.indexOf(close, open[0].length)
  if (end < 0 || end > 1_000_000) return text
  const history = text.slice(open[0].length, end)
  return history.startsWith(header) && !history.includes(open[1]) &&
    new TextEncoder().encode(history).length === Number(open[2]) ? text.slice(end + close.length) : text
}
