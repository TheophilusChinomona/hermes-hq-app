import type { Message } from './types'

// The desktop session serves only the fixed, sandboxed page runner here.
export const inlinePageURL = 'hq-plugin://chat/page'

export function pageReply(message: Message) {
  return (
    message.role === 'assistant' &&
    !message.pending &&
    !message.author &&
    !message.protectedTurn &&
    !message.commentary &&
    !message.stopped &&
    !message.partialOutput
  )
}

export function fitsPage(text: string) {
  const limit = 2 * 1024 * 1024
  return text.length < limit && new TextEncoder().encode(text).length < limit
}

export function htmlDocument(text: string) {
  return (
    /^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(text) && /<\/html>\s*$/i.test(text) && fitsPage(text)
  )
}
