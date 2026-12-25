import type { ToolLevel } from '../../electron/mcpPolicies'

type Tool = { name: string; level: ToolLevel; stored: ToolLevel }
type Draft = Record<string, ToolLevel>
const now = (tool: Tool, draft: Draft) => draft[tool.name] ?? tool.level

export const allOn = (tools: Tool[], draft: Draft) => tools.every((tool) => now(tool, draft) !== 'blocked')
/** Every tool on one level, whatever it was. */
export const setAllLevels = (tools: Tool[], draft: Draft, level: ToolLevel): Draft => ({
  ...draft,
  ...Object.fromEntries(tools.map((tool) => [tool.name, level])),
})
/**
 * On brings back only the tools that are off, each at the level it had before this edit or the stored one.
 * `asks` is false on a gateway that can't enforce approval levels, where those tools stay off.
 */
export function setAllOn(tools: Tool[], draft: Draft, last: Draft, on: boolean, asks: boolean): Draft {
  const next = { ...draft }
  for (const tool of tools) {
    if (!on) next[tool.name] = 'blocked'
    else if (now(tool, draft) === 'blocked') {
      const level = last[tool.name] ?? tool.stored
      if (asks || level === 'always_allow') next[tool.name] = level
    }
  }
  return next
}
/** The level each tool had when it was last on, kept while it is switched off. */
export function lastLevels(tools: Tool[], draft: Draft, last: Draft): Draft {
  return {
    ...last,
    ...Object.fromEntries(
      tools.flatMap((tool) => (now(tool, draft) === 'blocked' ? [] : [[tool.name, now(tool, draft)]])),
    ),
  }
}
