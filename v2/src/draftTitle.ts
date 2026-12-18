// Use the same device, Bot and project scope as the draft text. The caption
// for an unnamed draft (including a project name) is never a title to send.
export const draftTitleKey = (key: string) => 'hq.draft:' + key + '::title'

export function readDraftTitle(key: string) {
  if (!key.includes('::draft-')) return
  try {
    const title = JSON.parse(localStorage.getItem(draftTitleKey(key)) ?? 'null')
    if (typeof title === 'string' && title.trim()) return title
  } catch {
    // A missing or unreadable title must not prevent opening the draft.
  }
}
