// The address a Bot is opening, until its tab has been shown. Its page never takes the keys
// from the message box.
let page: string | undefined
export const openQuietly = (url: string) => {
  page = url
}
export function openedQuietly(url: string) {
  if (!url || url !== page) return false
  page = undefined
  return true
}
