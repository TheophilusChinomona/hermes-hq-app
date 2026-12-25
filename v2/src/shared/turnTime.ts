// How long a reply took, in the iPhone app's words. Unknown is shown as nothing, never as a guess.
/** "4s", "1m 12s", "1h 3m". Nothing under one second. */
export function turnTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 1) return
  const total = Math.round(seconds)
  if (total < 60) return total + 's'
  if (total < 3600) return Math.floor(total / 60) + 'm ' + (total % 60) + 's'
  return Math.floor(total / 3600) + 'h ' + Math.floor((total % 3600) / 60) + 'm'
}

/** One reply this Mac watched from start to finish. `words` finds it again once Hermes gives it a saved id. */
export type TurnMark = { scope: string; id: string; seconds: number; at: number; words: string }
const kept = 200
const settling = 2 * 60_000

export function readMarks(saved: string | null): TurnMark[] {
  try {
    const value: unknown = JSON.parse(saved ?? '[]')
    if (!Array.isArray(value)) return []
    return value
      .filter(
        (mark): mark is TurnMark =>
          !!mark &&
          typeof mark.scope === 'string' &&
          typeof mark.id === 'string' &&
          typeof mark.words === 'string' &&
          Number.isFinite(mark.at) &&
          Number.isFinite(mark.seconds) &&
          mark.seconds >= 0,
      )
      .slice(-kept)
  } catch {
    return []
  }
}

export function addMark(marks: TurnMark[], mark: TurnMark) {
  if (!mark.scope || !mark.id || !Number.isFinite(mark.seconds) || mark.seconds < 0 || mark.seconds >= 86_400)
    return marks
  return [...marks.filter((old) => old.scope !== mark.scope || old.id !== mark.id), mark].slice(-kept)
}

/** A short fingerprint, so no words of a chat are kept with its times. */
export function fingerprint(text: string) {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return text.length + ':' + (hash >>> 0).toString(36)
}

export function findMark(
  marks: TurnMark[],
  scope: string,
  reply: { id: string; text: string; time: number },
) {
  const own = marks.findLast((mark) => mark.scope === scope && mark.id === reply.id)
  if (own) return own
  // A reply that arrived live has a temporary id until the chat is read again.
  const words = fingerprint(reply.text)
  return marks.findLast(
    (mark) =>
      mark.scope === scope &&
      !mark.id.startsWith('row:') &&
      mark.words === words &&
      Math.abs(mark.at - reply.time) < settling,
  )
}
