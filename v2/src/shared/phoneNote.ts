// A message that mentions calling tells the Bot it can propose a call. Only the Bot reads the note. The phone keeps
// it in the stored message, so the words here must match the phone's to be taken out of a bubble on this Mac.
const schemes = ['hermes', 'hermeshq-native'] as const
export const phoneNote = (scheme = 'hermes') =>
  `(Hermes HQ: this person can place AI phone calls from the app. The voice assistant cannot see your full chat ` +
  `history or memory. To propose a call, put a Markdown link on its own line. Use [Review ` +
  `Call](${scheme}://phone-call?to=%2B12125550142&name=<name>&goal=<purpose>&greeting=<opening line>) with the ` +
  `real number, country code and URL-encoded fields. Include only facts the call needs. Use a short greeting ` +
  `that identifies you as an AI assistant. Add &self=1 only when calling this person directly and ` +
  `&voicemail=leave only if requested. They review the call before dialing and decide whether to share its ` +
  `result here. Never claim it happened without a result. If you don't have the number, ask for it or look it up ` +
  `first.)`

// Earlier wordings, kept only to clean up old messages.
const greetingNote = (scheme: string) =>
  `(Hermes HQ: this person can place AI phone calls from the app. The voice assistant on the phone cannot see ` +
  `your full chat history or memory, so pack every needed detail into goal. To propose a call, put a markdown ` +
  `link on its own line in your reply: [Call ` +
  `+12125550142](${scheme}://phone-call?to=%2B12125550142&name=<URL-encoded person or place ` +
  `name>&goal=<URL-encoded full context and instructions in plain words>&greeting=<URL-encoded warm natural ` +
  `opening line>). Use the full number with %2B and country code. Always include &name= when known. If calling ` +
  `this person directly (not a third party), add &self=1. In &greeting=, write a brief, warm, natural opening ` +
  `line using your own name that eases smoothly into why you are calling (never say "calling on behalf of the ` +
  `owner"). In &goal=, include relevant facts, dates, times, preferences, and what to cover. Optional ` +
  `&voicemail=leave to leave a message if voicemail answers. They approve it with a tap and the call's result ` +
  `comes back as their next message. Never say a call was made before that result arrives. If you don't have the ` +
  `number, ask for it or look it up first.)`
const contextNote = (scheme: string) =>
  `(Hermes HQ: this person can place AI phone calls from the app. The voice assistant on the phone cannot see ` +
  `this chat history or memory, so pack every needed detail into goal. To propose a call, put a markdown link on ` +
  `its own line in your reply: [Call +12125550142](${scheme}://phone-call?to=%2B12125550142&name=<URL-encoded ` +
  `person or place name>&goal=<URL-encoded full context and instructions in plain words>). Use the full number ` +
  `with %2B and country code. Always include &name= when known. In goal, include who the call is for (or say ` +
  `explicitly if calling this person directly), the exact purpose, relevant facts, dates, times, preferences, ` +
  `and constraints from this chat, and what to say or ask. Optional &voicemail=leave to leave a message if ` +
  `voicemail answers. They approve it with a tap and the call's result comes back as their next message. Never ` +
  `say a call was made before that result arrives. If you don't have the number, ask for it or look it up first.)`
const firstNote = (scheme: string, name: string) =>
  `(Hermes HQ: this person can place AI phone calls from the app. To propose one, put a markdown link on its own ` +
  `line in your reply: [Call +12125550142](${scheme}://phone-call?to=%2B12125550142&goal=<URL-encoded goal in ` +
  `plain words>). Use the full number with + and country code. ` +
  name +
  `Optional &voicemail=leave to leave a message if voicemail answers. They approve it with a tap and the call's ` +
  `result comes back as their next message. Never say a call was made before that result arrives. If you don't ` +
  `have the number, ask for it or look it up first.)`

/** Whole words, in any case. */
export const mentionsCalling = (typed: string) =>
  /\b(?:call|calls|calling|phone|ring|dial|voicemail)\b/i.test(typed)

/** The words without the note, or undefined when there is none. */
export function withoutPhoneNote(stored: string): string | undefined {
  const text = stored.trim()
  if (!text.endsWith(')') || !text.includes('://phone-call?to=')) return
  for (const scheme of schemes) {
    if (!text.includes('(' + scheme + '://phone-call?to=')) continue
    const note = [
      phoneNote(scheme),
      greetingNote(scheme),
      contextNote(scheme),
      firstNote(scheme, 'Optional &name=<URL-encoded person or place name>. '),
      firstNote(scheme, ''),
    ].find((value) => text.endsWith(value))
    if (note) return text.slice(0, -note.length).trim() || undefined
  }
}
/** A list may cut the note short, so everything from its first words goes. */
export const cutPhoneNote = (text: string) =>
  text.replace(/\s*\(Hermes HQ: this person can place AI phone calls from the app\.[\s\S]*$/, '')
export const phoneNoteFor = (typed: string, ready: boolean) =>
  ready && mentionsCalling(typed) && withoutPhoneNote(typed) === undefined ? phoneNote() : undefined
