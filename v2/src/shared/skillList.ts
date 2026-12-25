import { displayName } from './displayName'
import { fill } from './modelFallback'
import { uiText } from './localization'

export type SkillDetail = {
  name: string
  description: string
  category: string
  usage?: number
  locked: boolean
}
type Installed = { name: string; enabled?: boolean }

/** "Research · Used 30 times · Locked · What it does". */
export function skillCaption(detail: SkillDetail) {
  const used = detail.usage ?? 0
  return [
    displayName(detail.category || 'general'),
    used > 0 && fill(used === 1 ? 'Used %@ time' : 'Used %@ times', String(used)),
    detail.locked && uiText('Locked'),
    detail.description,
  ]
    .filter(Boolean)
    .join(' · ')
}
/** Matching name, description or category, most used first. Without use counts Hermes's own order stays. */
export function shownSkills<T extends Installed>(
  list: T[],
  details: Map<string, SkillDetail>,
  query: string,
) {
  const term = query.trim().toLocaleLowerCase()
  const found = list.filter(({ name }) => {
    const detail = details.get(name)
    return [
      name,
      displayName(name),
      detail?.description,
      detail?.category,
      detail && displayName(detail.category),
    ].some((text) => text?.toLocaleLowerCase().includes(term))
  })
  if (!details.size) return found
  const uses = (skill: T) => details.get(skill.name)?.usage ?? 0
  return found.sort(
    (a, b) => uses(b) - uses(a) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  )
}
/** Skills that are on and have a real zero use count. An absent count never means unused. */
export function unusedSkills<T extends Installed>(list: T[], details: Map<string, SkillDetail>) {
  return list.filter((skill) => skill.enabled !== false && details.get(skill.name)?.usage === 0)
}
