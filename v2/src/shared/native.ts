import places from '../../native/places.json' with { type: 'json' }

export const nativeGroups = Object.entries(places).map(([group, items]) => ({
  group,
  entries: Object.entries(items).map(([id, title]) => ({ id, title })),
}))
const allowed = new Set(nativeGroups.flatMap(({ entries }) => entries.map(({ id }) => id)))
export function workspaceURL(id: string) {
  if (!allowed.has(id)) throw new Error('Unknown HQ destination.')
  return 'hqbot-workspace://open/' + id
}
