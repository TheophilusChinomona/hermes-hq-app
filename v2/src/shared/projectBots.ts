/** The bots a project belongs to, or undefined when this gateway keeps projects per bot. */
export function projectBots(project: { agents?: unknown }) {
  if (!Array.isArray(project.agents)) return
  return [...new Set(project.agents.filter((id): id is string => typeof id === 'string' && !!id))]
}
/** The full list to send after one switch. A project always keeps at least one bot, and a bot
 * this window cannot show stays attached. */
export function changeProjectBots(agents: string[], id: string, on: boolean) {
  const next = on ? [...new Set([...agents, id])] : agents.filter((agent) => agent !== id)
  return next.length ? next : undefined
}
