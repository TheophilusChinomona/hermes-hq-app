import { uiText } from '../shared/localization'
import { pickerUsage } from '../shared/pickerUsage'
import type { ProviderLimits } from '../shared/usageLimits'
import { modal, openAgent } from '../store'
import { useUsageDirection } from './useUsage'

/** What is left on each signed-in account, under its provider in the model menu. */
export function PickerUsage({ groups, slug, now, profile }: {
  groups: ProviderLimits[]
  slug: string
  now: number
  profile: string
}) {
  const direction = useUsageDirection()
  const { lines, accounts } = pickerUsage(groups, slug, now, direction)
  if (!lines.length) return null
  return (
    <p className="hint picker-usage">
      {lines.map((text, i) => <span key={i}>{text}</span>)}
      {accounts && (
        <button className="link" onClick={() => { modal(); openAgent('model', 'provider-accounts', profile) }}>
          {uiText('%@ accounts').replace('%@', String(accounts))}
        </button>
      )}
    </p>
  )
}
