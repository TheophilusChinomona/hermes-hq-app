import type { Message } from './types'

/**
 * What Copy, Read aloud and Share take from a folded result. A scheduled report or a message
 * from another Bot is whole on its own. Anything else is its title over what the work reported.
 */
export function updateWords(m: Pick<Message, 'text' | 'result' | 'update'>) {
  const title = (m.update?.title ?? m.text).trim()
  const body = (m.update ? m.text : (m.result ?? '')).trim()
  if (body && (m.update?.kind === 'job' || m.update?.deliveryTarget)) return body
  if (!body || body === title) return title
  return title ? title + '\n\n' + body : body
}
