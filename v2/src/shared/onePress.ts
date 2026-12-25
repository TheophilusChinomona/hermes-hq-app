let last: { text: string; at: number } | undefined
/** A double click on a suggestion sends it once. */
export function firstPress(text: string, now = Date.now()) {
  if (last?.text === text && now - last.at < 1000) return false
  last = { text, at: now }
  return true
}
