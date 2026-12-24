import { errorText } from './identity'
import type { BackupModel, ModelEdit, ModelSetupRequest, ModelSetupResult } from './modelSetup'

/** Presets and routes stay out: their names belong to one Bot. */
export type SharedEdit = Extract<ModelEdit, { area: 'helpers' | 'fallbacks' | 'delegation' }>
export const canShare = (edit: ModelEdit): edit is SharedEdit =>
  edit.area === 'helpers' || edit.area === 'fallbacks' || edit.area === 'delegation'
export type ApplyResult = { id: string; error?: string }

// `source` ties an entry to its saved record. Another Bot has its own list, so match entries
// there: an unchanged entry keeps that Bot's saved key, and any other is added as new.
const portable = (rows: BackupModel[], existing: BackupModel[] = []) => rows.map(({ source: _source, ...row }) => {
  const own = existing.find((item) => item.provider === row.provider && item.model === row.model && item.endpoint === row.endpoint)
  return own?.source === undefined ? row : { ...row, source: own.source }
})
function forBot(edit: SharedEdit, current: ModelSetupResult): SharedEdit {
  if (edit.area === 'fallbacks') {
    const { reconcile: _reconcile, ...rest } = edit
    const { entries, legacy } = (current as ModelSetupResult<'fallbacks'>).data
    return { ...rest, entries: portable(edit.entries, entries), ...(legacy ? { reconcile: true } : {}) }
  }
  if (edit.area === 'delegation') {
    const { fallbacks } = edit.settings
    const own = (current as ModelSetupResult<'delegation'>).data.fallbacks
    return fallbacks ? { ...edit, settings: { ...edit.settings, fallbacks: portable(fallbacks, own) } } : edit
  }
  const { confirmation: _confirmation, ...rest } = edit
  return rest
}

/** Saves one reviewed change for each Bot against that Bot's own current settings.
 * One failure never stops the rest. */
export async function applyToBots(
  ids: string[],
  edit: SharedEdit,
  call: (q: ModelSetupRequest) => Promise<ModelSetupResult>,
  costAccepted: boolean,
): Promise<ApplyResult[]> {
  const results: ApplyResult[] = []
  for (const id of ids) {
    try {
      const current = await call({ profile: id, action: 'load', area: edit.area })
      const next = forBot(edit, current)
      const save = (value: SharedEdit) => call({ profile: id, action: 'save', expected: current.revision, edit: value })
      const saved = await save(next)
      if (saved.confirmation) {
        if (!costAccepted || next.area !== 'helpers') throw Error(saved.warning || 'Review this model’s cost for this Bot.')
        await save({ ...next, confirmation: saved.confirmation })
      }
      results.push({ id })
    } catch (e) {
      results.push({ id, error: errorText(e) })
    }
  }
  return results
}
