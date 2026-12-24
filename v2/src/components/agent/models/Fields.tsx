import { uiText } from '../../../shared/localization'
import { createContext, useContext, useId } from 'react'
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react'
import type { ModelOptionProvider } from '../../../../vendor/hermes/gateway-contract.generated'
import type { JobModel } from '../../../shared/jobs'
import { efforts, moveItem, type BackupModel } from '../../../shared/modelSetup'
import { capabilitiesFor, offersPersistent } from '../../../shared/effort'
import { alias, compareProviders, modelCatalog } from '../../../shared/providerMenus'
import { useHQ } from '../../../store'
import { Button } from '../../ui'

export const Catalog = createContext<ModelOptionProvider[]>([])
export function useProvider(value: JobModel) {
  return useContext(Catalog).find((p) => p.slug === value.provider)
}
export function Choice({
  label,
  value,
  change,
  clear,
  excludeMixture = false,
  manual = true,
}: {
  label: string
  value: JobModel
  change: (value: JobModel) => void
  clear?: string
  excludeMixture?: boolean
  manual?: boolean
}) {
  const providers = useContext(Catalog)
  const prefs = useHQ((s) => s.prefs.providerPrefs)
  const options = modelCatalog(prefs, providers, value.provider, value.model)
    .filter((p) => !excludeMixture || p.slug !== 'moa')
    .sort(compareProviders)
    .flatMap((p) => (p.models ?? []).map((model) => ({ provider: p.slug, model })))
  const current = options.findIndex((row) => row.provider === value.provider && row.model === value.model)
  if (current < 0 && value.model) options.unshift({ provider: value.provider, model: value.model })
  const selected = options.findIndex((row) => row.provider === value.provider && row.model === value.model)
  return (
    <>
      <label>
        {label}
        <select
          className="field"
          aria-label={label}
          value={selected}
          onChange={(e) => change(options[Number(e.target.value)] || { provider: '', model: '' })}
        >
          <option value={-1} disabled={!clear}>
            {clear || uiText("Choose a model")}
          </option>
          {options.map(({ model, provider }, i) => (
            <option key={i} value={i}>
              {alias(prefs, provider, model) || model} · {alias(prefs, provider) || provider}
            </option>
          ))}
        </select>
      </label>
      {manual && (
        <details>
          <summary>{uiText("Enter model IDs")}</summary>
          <div className="setup-pair">
            <Text
              label={uiText("Provider ID")}
              value={value.provider}
              change={(provider) => change({ provider, model: value.model })}
            />
            <Text
              label={uiText("Model ID")}
              value={value.model}
              change={(model) => change({ provider: value.provider, model })}
            />
          </div>
        </details>
      )}
    </>
  )
}
export function Level({
  choice,
  value,
  change,
  label = 'Reasoning effort',
  fallback = 'Inherit',
}: {
  choice: JobModel
  value: string
  change: (next: string) => void
  label?: string
  fallback?: string
}) {
  const caps = capabilitiesFor(useProvider(choice), choice.model)
  const options: string[] = caps?.reasoning_efforts?.length
    ? ['', ...(caps.can_disable_reasoning ? ['none'] : []), ...caps.reasoning_efforts]
    : efforts.filter((id) => id !== 'persistent')
  // The menu always keeps a level that is already saved.
  if (offersPersistent(caps) && !options.includes('persistent')) options.push('persistent')
  return <Dropdown label={label} value={value} list={options} change={change} blank={fallback} />
}
export function Dropdown({
  label,
  value,
  list,
  blank = 'Default',
  change,
}: {
  label: string
  value: string
  list: readonly string[]
  blank?: string
  change: (s: string) => void
}) {
  return (
    <label>
      {label}
      <select className="field" aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {[...new Set([...list, value])].map((s) => (
          <option key={s} value={s}>
            {s ? s[0].toUpperCase() + s.slice(1).replaceAll('_', ' ') : blank}
          </option>
        ))}
      </select>
    </label>
  )
}
export function Text({
  label,
  value,
  change,
  secret,
  placeholder,
  max = 256,
}: {
  label: string
  value?: string
  change: (s: string) => void
  secret?: boolean
  placeholder?: string
  max?: number
}) {
  return (
    <label>
      {label}
      <input
        className="field"
        type={secret ? 'password' : 'text'}
        autoComplete={secret ? 'new-password' : 'off'}
        aria-label={label}
        value={value ?? ''}
        placeholder={placeholder}
        maxLength={max}
        onChange={(e) => change(e.target.value)}
        spellCheck={false}
      />
    </label>
  )
}
export function NumberField({
  label,
  value,
  change,
  min = 0,
  optional,
  step = 1,
}: {
  label: string
  value?: number | null
  change: (n?: number) => void
  min?: number
  step?: number
  optional?: boolean
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        className="field"
        step={step}
        min={min}
        value={value ?? ''}
        placeholder={optional ? uiText("Inherit") : ''}
        required={!optional}
        onChange={(e) => change(e.target.value === '' ? undefined : e.target.valueAsNumber)}
      />
    </label>
  )
}
export function Check({
  label,
  value,
  change,
}: {
  label: string
  value: boolean
  change: (value: boolean) => void
}) {
  return (
    <label className="setup-check">
      <input type="checkbox" checked={value} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  )
}
export function Ordering<T>({
  rows,
  index,
  change,
  keepOne,
  label,
}: {
  rows: T[]
  index: number
  change: (rows: T[]) => void
  keepOne?: boolean
  label: string
}) {
  return (
    <div className="setup-order">
      <Button
        plain
        label={'Move ' + label + ' up'}
        disabled={!index}
        icon={ChevronUp}
        onClick={() => change(moveItem(rows, index, index - 1))}
      />
      <Button
        plain
        label={'Move ' + label + ' down'}
        disabled={index === rows.length - 1}
        icon={ChevronDown}
        onClick={() => change(moveItem(rows, index, index + 1))}
      />
      <Button
        plain
        label={'Remove ' + label}
        disabled={keepOne && rows.length === 1}
        icon={Trash2}
        onClick={() => change(rows.filter((_, i) => i !== index))}
      />
    </div>
  )
}
export function EndPoint({ value, change }: { value: string; change: (url: string) => void }) {
  return <Text label={uiText("Endpoint")} value={value} change={change} max={2048} placeholder={uiText("Provider default")} />
}
export function Chain({
  entries,
  change,
  inherited = false,
}: {
  entries?: BackupModel[]
  change: (list?: BackupModel[]) => void
  inherited?: boolean
}) {
  const id = useId()
  const rows = entries ?? []
  return (
    <div className="setup-list">
      {inherited && (
        <label>
          Fallback policy
          <select
            className="field"
            value={entries === undefined ? 'inherit' : entries.length ? 'ordered' : 'none'}
            onChange={(e) =>
              change(
                e.target.value === 'inherit'
                  ? undefined
                  : e.target.value === 'none'
                    ? []
                    : [{ provider: '', model: '', endpoint: '' }],
              )
            }
          >
            <option value="inherit">{uiText("Inherit")}</option>
            <option value="none">{uiText("No fallback")}</option>
            <option value="ordered">{uiText("Ordered list")}</option>
          </select>
        </label>
      )}
      {rows.map((entry, i) => {
        const patch = (fields: Partial<BackupModel>) =>
          change(rows.map((r, n) => (n === i ? { ...r, ...fields } : r)))
        return (
          <div className="setup-block" key={id + (entry.source ?? 'new-' + i)}>
            <div className="setup-line">
              <strong>Fallback {i + 1}</strong>
              <Ordering rows={rows} index={i} label={'fallback ' + (i + 1)} change={change} />
            </div>
            <Choice
              label={'Fallback model ' + (i + 1)}
              value={entry}
              change={(m) => patch({ ...m, ...(entry.provider === m.provider ? {} : { endpoint: '' }) })}
            />
            <EndPoint value={entry.endpoint} change={(endpoint) => patch({ endpoint })} />
          </div>
        )
      })}
      <button
        type="button"
        className="secondary"
        onClick={() => change([...rows, { provider: '', model: '', endpoint: '' }])}
      >
        Add fallback
      </button>
    </div>
  )
}
