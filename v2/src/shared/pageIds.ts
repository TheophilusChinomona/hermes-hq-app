import { clawPlaces } from './clawSections'

// The same page has another id on iPhone. Cards are shared, so they are saved under that one.
const phoneIds: Record<string, string> = {
  kanban: 'board',
  pinned: 'tiles',
  favorites: 'quick-actions',
  passwords: 'vault',
}
const ownIds = new Map(
  Object.entries(phoneIds)
    .filter(([id]) => id !== 'favorites')
    .map(([phone, id]) => [id, phone]),
)
// On OpenClaw iPhone keeps these ids for the matching OpenClaw pages.
const clawIds: Record<string, string> = {
  files: 'openclaw:files',
  messaging: 'openclaw:channels',
  'command-center': 'openclaw:status',
  profiles: 'openclaw:agents',
  'import-sessions': 'openclaw:import-sessions',
}
const ownClawIds = new Map(Object.entries(clawIds).map(([phone, id]) => [id, phone]))
/** This window's id for a saved page. */
export function placeOfPage(page: string, openClaw: boolean) {
  if (openClaw && Object.hasOwn(clawIds, page)) return clawIds[page]
  if (Object.hasOwn(phoneIds, page)) return phoneIds[page]
  const claw = page.replace(/^openclaw-/, 'openclaw:')
  return Object.hasOwn(clawPlaces, claw) ? claw : page
}
/** The id to save, which iPhone reads. */
export const savedPage = (place: string) =>
  ownIds.get(place) ?? ownClawIds.get(place) ?? place.replace(/^openclaw:/, 'openclaw-')
