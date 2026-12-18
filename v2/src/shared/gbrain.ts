export const brainPlugin = 'hermes-hq-gbrain'
export const validFactId = (id?: string) =>
  !!id && typeof id === 'string' && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
export const validBrainSource = (id: string) => /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(id)
export const validBrainSlug = (slug: string) =>
  slug.length <= 255 &&
  slug.split(/[:/]/).every((part) => /^[\p{L}\p{N}\p{M}_][\p{L}\p{N}\p{M}_.-]*$/u.test(part))

// HQ already omits an app note from the conversation, including in shortened previews.
const citationNote =
  '[Hermes HQ GBrain note, not from the person: Use GBrain read tools to answer this question. ' +
  'Cite pages as [Title](#gbrain/slug?source_id=id) using the returned slug and source ID. ' +
  'Omit the query string if no source ID is available. Say when you cannot find evidence.]'
export const brainQuestion = (text: string) => 'Ask GBrain · ' + text.trim() + '\n\n' + citationNote

// A citation is a local fragment. A reply can name a page but cannot choose
// another gateway, Bot or HTTP route.
export function brainCitation(href: string) {
  if (href.length > 3200) return
  const match = /^#gbrain\/([^?#]+)(?:\?source_id=([^?#]+))?$/.exec(href)
  if (!match || (match[2] !== undefined && !validBrainSource(match[2]))) return
  try {
    const slug = decodeURIComponent(match[1])
    if (validBrainSlug(slug)) return { slug, sourceId: match[2] }
  } catch {
    return
  }
}

export type GBrainItem = {
  title: string
  slug: string
  sourceId?: string
  text: string
  date?: string
  type?: string
  visibility?: string
  provenance?: string
  id?: string
}
export type GBrainData = {
  ready: boolean
  enabled: boolean
  canSave: boolean
  supportsAsk: boolean
  canCorrect?: boolean
  autoRecall?: boolean
  count?: number
  error?: string
  results: GBrainItem[]
  facts: GBrainItem[]
  page?: GBrainItem
  brief?: boolean
  links?: GBrainItem[]
  timeline?: { date: string; text: string }[]
  warning?: string
}
export type GBrainQuery = { profile: string } & (
  | { action: 'status' }
  | { action: 'pages' | 'facts' | 'ask'; q: string }
  | { action: 'page'; slug: string; sourceId?: string; brief: boolean }
  | { action: 'save'; fact: string; visibility: 'private' | 'world' }
  | { action: 'correct'; fact: string; original: GBrainItem }
  | { action: 'recall'; enabled: boolean }
)
