import { fill } from './modelFallback'
import { uiText } from './localization'

export type NousTool = {
  slug: string
  facet: string
  enabled: boolean
  locked: boolean
  org?: boolean
  deprecated: boolean
}

/** The facets each quick choice turns off. Everything else it may change is turned on. */
export const quickChoices = [
  ['Read Only', ['destructive', 'write']],
  ['Turn Off Destructive', ['destructive']],
  ['Everything On', []],
] as const satisfies readonly (readonly [string, readonly string[]])[]

type Draft = Record<string, boolean>
// Deprecated tools and tools an organization controls keep whatever access they have.
const movable = (tools: NousTool[]) => tools.filter((tool) => !tool.deprecated && !tool.locked)

export function quickDraft(tools: NousTool[], draft: Draft, off: readonly string[]): Draft {
  return {
    ...draft,
    ...Object.fromEntries(movable(tools).map((tool) => [tool.slug, !off.includes(tool.facet)])),
  }
}

export function setAllTools(tools: NousTool[], draft: Draft, on: boolean): Draft {
  return { ...draft, ...Object.fromEntries(movable(tools).map((tool) => [tool.slug, on])) }
}

export function allToolsOn(tools: NousTool[], draft: Draft) {
  return movable(tools).every((tool) => draft[tool.slug] ?? tool.enabled)
}

/**
 * Every switch the person can set, so "Save Over" keeps all of them and not only the last few edits.
 * A tool the organization holds off is nobody's choice, so it stays out even if it is released later.
 */
export function wholeDraft(tools: NousTool[], draft: Draft): Draft {
  return Object.fromEntries(
    tools.filter((tool) => !tool.locked).map((tool) => [tool.slug, draft[tool.slug] ?? tool.enabled]),
  )
}
/** What must change in their saved rules to match mine. Tools the organization controls stay as they are. */
export function overTheirs(theirs: NousTool[], mine: Draft): Draft {
  return Object.fromEntries(
    theirs
      .filter((tool) => !tool.locked && Object.hasOwn(mine, tool.slug) && mine[tool.slug] !== tool.enabled)
      .map((tool) => [tool.slug, mine[tool.slug]]),
  )
}
export function conflictWords(theirs: NousTool[], mine: Draft) {
  const changes = Object.values(overTheirs(theirs, mine))
  const off = changes.filter((on) => on).length,
    on = changes.length - off
  const they = [
    off > 0 &&
      fill(off === 1 ? 'turned off %@ tool you have on' : 'turned off %@ tools you have on', String(off)),
    on > 0 &&
      fill(
        on === 1 ? 'left %@ tool on that you turned off' : 'left %@ tools on that you turned off',
        String(on),
      ),
  ].filter(Boolean)
  const said =
    they.length > 1
      ? fill('They %@, and %@.', ...(they as string[]))
      : they.length
        ? fill('They %@.', they[0] as string)
        : ''
  return [said, uiText('Your edits stay on screen; nothing was written.')].filter(Boolean).join(' ')
}
export function facetWord(facet: string) {
  return uiText(
    facet === 'read'
      ? 'Read'
      : facet === 'write'
        ? 'Write'
        : facet === 'destructive'
          ? 'Destructive'
          : 'Unknown effect',
  )
}
