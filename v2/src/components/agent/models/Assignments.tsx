import { uiText } from '../../../shared/localization'
import { errorWords } from '../../../shared/errorWords'
import { useLayoutEffect, useState } from 'react'
import { pretty } from '../../../shared/agent'
import { errorText } from '../../../shared/identity'
import { modelTitle } from '../../../shared/tileModels'
import {
  copyPreset,
  emptySlot,
  mixtureIssue,
  presetName,
  protocols,
  removePreset,
  type BackupModel,
  type DelegateDefaults,
  type HelperTask,
  type Mixture,
  type Slot,
} from '../../../shared/modelSetup'
import { Row, Section } from '../../ui'
import { Choice, Chain, Check, Dropdown, EndPoint, Level, NumberField, Ordering, Text } from './Fields'
import type { Editor } from './types'

export function useProtection(dirty: boolean, protect: Editor<'helpers'>['protect']) {
  // Escape can follow an edit before a passive effect updates the dialog guard.
  useLayoutEffect(() => {
    if (dirty) protect('setting edit')
    return () => protect()
  }, [dirty, protect])
}
const changed = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b)
export function Helpers({ data, review, protect }: Editor<'helpers'>) {
  const [task, select] = useState<HelperTask>()
  const [query, search] = useState('')
  const source = data.tasks.find((t) => t.task === task?.task)
  const dirty = !!task && changed(task, source)
  useProtection(dirty, protect)
  const shown = data.tasks.filter((t) =>
    [t.task, t.label, t.model, t.provider, t.hint, t.plugin]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  )
  const title = (t: HelperTask) => t.label || pretty(t.task)
  if (!task)
    return (
      <>
        <p className="hint">Main model · {modelTitle(data.main)}</p>
        <input
          type="search"
          className="field"
          aria-label={uiText("Find a helper")}
          placeholder={uiText("Find a helper")}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <Section>
          {shown.map((t) => (
            <Row
              key={t.task}
              action={() => select(t)}
              detail={[
                t.model
                  ? modelTitle(t)
                  : t.provider === 'main'
                    ? 'Main model'
                    : t.inherit
                      ? 'Follows ' + pretty(t.inherit)
                      : 'Automatic',
                t.effort,
                t.plugin,
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              {title(t)}
            </Row>
          ))}
          {!shown.length && (
            <Row>{data.tasks.length ? 'No matching helpers' : 'No helper models available'}</Row>
          )}
        </Section>
      </>
    )
  const patch = (v: Partial<HelperTask>) => select({ ...task, ...v })
  return (
    <div className="setup-list">
      <div className="setup-line">
        <strong>{title(task)}</strong>
        <button className="secondary" onClick={() => select(undefined)}>
          {dirty ? 'Discard edit' : 'All helpers'}
        </button>
      </div>
      {task.hint && <p className="hint">{task.hint}</p>}
      {task.effective && <p className="hint">Currently using {modelTitle(task.effective)}</p>}
      <div className="setup-actions">
        <button
          className="secondary"
          aria-pressed={task.provider === 'main' && !task.model}
          onClick={() => patch({ model: '', provider: 'main', effort: '', endpoint: '' })}
        >
          Use main model
        </button>
        <button
          className="secondary"
          aria-pressed={task.provider === 'auto' && !task.model}
          onClick={() => patch({ model: '', provider: 'auto', effort: '', endpoint: '' })}
        >
          {uiText("Automatic")}
        </button>
      </div>
      <Choice
        label={uiText("Helper model")}
        value={task}
        clear={task.provider === 'main' ? 'Main model' : 'Automatic'}
        change={(next) =>
          patch({
            ...next,
            provider: next.provider || 'auto',
            endpoint: next.provider === task.provider ? task.endpoint : '',
          })
        }
      />
      <Level choice={task} value={task.effort} change={(effort) => patch({ effort })} />
      {task.model && <EndPoint value={task.endpoint} change={(endpoint) => patch({ endpoint })} />}
      {source?.endpoint && source.endpoint !== task.endpoint && (
        <p className="hint">{uiText("Switching endpoints may clear the previous endpoint’s credentials.")}</p>
      )}
      <button
        className="primary"
        disabled={!dirty}
        onClick={() =>
          review(
            {
              area: 'helpers',
              task: task.task,
              choice: { model: task.model, provider: task.provider },
              effort: task.effort,
              endpoint: task.endpoint,
            },
            [
              title(task),
              task.model
                ? modelTitle(task)
                : task.provider === 'main'
                  ? 'Follow the main model'
                  : 'Automatic',
              task.endpoint,
              task.effort,
            ]
              .filter(Boolean)
              .join(' · '),
          )
        }
      >
        Review helper model
      </button>
    </div>
  )
}

function Picker({ value, label, set }: { value: Slot; label: string; set: (slot: Slot) => void }) {
  return (
    <>
      <Choice label={label} value={value} excludeMixture change={(m) => set({ ...value, ...m })} />
      <Level
        label={label + ' effort'}
        choice={value}
        value={value.effort}
        change={(effort) => set({ ...value, effort })}
        fallback="Provider default"
      />
    </>
  )
}
export function MixtureEditor({ data, review, protect }: Editor<'mixture'>) {
  const [value, edit] = useState(data)
  const [name, choose] = useState(data.default)
  const [adding, create] = useState<'new' | 'copy'>()
  const [title, type] = useState('')
  const [error, fail] = useState('')
  const [removing, ask] = useState(false)
  const current = value.presets.find((p) => p.name === name)!
  const patch = (v: Partial<Mixture>) =>
    edit({ ...value, presets: value.presets.map((t) => (t === current ? { ...t, ...v } : t)) })
  const change = (name: string) => {
    choose(name)
    create(undefined)
    ask(false)
    fail('')
    type('')
  }
  const references = current.references
  const dirty = changed(value, data)
  useProtection(dirty || !!title, protect)
  const issue = mixtureIssue(value)
  const add = () => {
    try {
      edit(copyPreset(value, title, adding === 'copy' ? current : undefined))
      change(presetName(title))
    } catch (e) {
      fail(errorText(e))
    }
  }
  const removed = data.presets.filter((old) => !value.presets.some((p) => p.name === old.name))
  function preview() {
    const description = value.presets
      .map((p) =>
        [
          p.name + (p.name === value.default ? ' (default)' : '') + (p.enabled ? '' : ' · Off'),
          p.references
            .filter((r) => r.enabled)
            .map((r) => modelTitle(r))
            .join(', ') +
            ' → ' +
            modelTitle(p.aggregator),
          p.cadence.replaceAll('_', ' '),
        ].join('\n'),
      )
      .join('\n\n')
    review(
      { area: 'mixture', mixture: value },
      description + (removed.length ? '\n\nRemove ' + removed.map((p) => p.name).join(', ') : ''),
      !!removed.length,
    )
  }
  return (
    <div className="setup-list">
      <p className="hint">
        Each reference model contributes an answer. The aggregator combines them. Each run can use several
        model calls.
      </p>
      <label>
        {uiText("Preset")}
        <select className="field" aria-label={uiText("Preset")} value={name} onChange={(e) => change(e.target.value)}>
          {value.presets.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
              {value.default === p.name ? ' · Default' : ''}
              {!p.enabled ? ' · Off' : ''}
            </option>
          ))}
        </select>
      </label>
      {adding ? (
        <div className="setup-block">
          <Text
            label={uiText("Preset name")}
            max={80}
            value={title}
            change={(v) => {
              type(v)
              fail('')
            }}
          />
          {!!title && <small>Model ID · {presetName(title)}</small>}
          {error && (
            <p role="alert" className="danger">
              {errorWords(error)}
            </p>
          )}
          <div className="setup-actions">
            <button className="secondary" onClick={() => change(name)}>
              {uiText("Cancel")}
            </button>
            <button className="primary" disabled={!title.trim()} onClick={add}>
              Create preset
            </button>
          </div>
        </div>
      ) : removing ? (
        <div className="setup-block">
          <strong>{uiText("Remove")} {name}?</strong>
          <p className="hint">
            Deleting a preset affects every chat that uses it. Review and save to finish.
          </p>
          <div className="setup-actions">
            <button className="secondary" onClick={() => ask(false)}>
              Keep preset
            </button>
            <button
              className="secondary danger"
              onClick={() => {
                const next = removePreset(value, name)
                edit(next)
                change(next.default)
              }}
            >
              Remove preset
            </button>
          </div>
        </div>
      ) : (
        <div className="setup-actions">
          <button className="secondary" onClick={() => create('new')}>
            New preset
          </button>
          <button className="secondary" onClick={() => create('copy')}>
            Copy preset
          </button>
          <button
            className="secondary"
            disabled={value.default === name}
            onClick={() => edit({ ...value, default: name })}
          >
            Make default
          </button>
          <button
            className="secondary danger"
            disabled={value.presets.length === 1}
            onClick={() => ask(true)}
          >
            Delete preset
          </button>
        </div>
      )}
      <Check label={uiText("Show in model menus")} value={current.enabled} change={(enabled) => patch({ enabled })} />
      <div className="setup-block">
        <strong>{uiText("Aggregator")}</strong>
        <Picker
          label={uiText("Aggregator model")}
          value={current.aggregator}
          set={(aggregator) => patch({ aggregator })}
        />
      </div>
      {references.map((r, i) => {
        const set = (s: Slot) => patch({ references: references.map((x, j) => (i === j ? s : x)) })
        return (
          <div className="setup-block" key={name + i}>
            <div className="setup-line">
              <strong>Reference {i + 1}</strong>
              <Ordering
                label={'reference ' + (i + 1)}
                rows={references}
                index={i}
                keepOne
                change={(references) => patch({ references })}
              />
            </div>
            <Picker label={'Reference model ' + (i + 1)} value={r} set={set} />
            <Check
              label={'Use reference ' + (i + 1)}
              value={r.enabled}
              change={(enabled) => set({ ...r, enabled })}
            />
          </div>
        )
      })}
      <button className="secondary" onClick={() => patch({ references: [...references, { ...emptySlot }] })}>
        Add reference
      </button>
      <label>
        {uiText("Run references")}
        <select
          className="field"
          aria-label={uiText("Run references")}
          value={current.cadence.split(':')[0]}
          onChange={(e) => patch({ cadence: e.target.value === 'every_n' ? 'every_n:2' : e.target.value })}
        >
          <option value="user_turn">{uiText("Once per message")}</option>
          <option value="per_iteration">{uiText("Every iteration")}</option>
          <option value="every_n">{uiText("Every few iterations")}</option>
        </select>
      </label>
      {current.cadence.startsWith('every_n:') && (
        <NumberField
          label={uiText("Iterations between runs")}
          min={2}
          value={Number(current.cadence.split(':')[1])}
          change={(n) => patch({ cadence: 'every_n:' + (n || 0) })}
        />
      )}
      <details>
        <summary>{uiText("Timeout, temperature and failed references")}</summary>
        <div className="setup-list">
          <NumberField
            label={uiText("Reference timeout in seconds")}
            min={1}
            value={current.timeout}
            change={(timeout) => patch({ timeout })}
            optional
          />
          <div className="setup-pair">
            <NumberField
              label={uiText("Reference temperature")}
              step={0.1}
              value={current.referenceTemperature}
              optional
              change={(referenceTemperature) => patch({ referenceTemperature })}
            />
            <NumberField
              label={uiText("Aggregator temperature")}
              step={0.1}
              value={current.aggregatorTemperature}
              optional
              change={(aggregatorTemperature) => patch({ aggregatorTemperature })}
            />
          </div>
          <Check
            label={uiText("Report failed references")}
            value={current.degraded === 'loud'}
            change={(v) => patch({ degraded: v ? 'loud' : 'silent' })}
          />
        </div>
      </details>
      {issue && (
        <p role="alert" className="hint">
          {issue}
        </p>
      )}
      <button className="primary" disabled={!dirty || !!issue || !!adding || removing} onClick={preview}>
        Review presets
      </button>
    </div>
  )
}

const chainText = (rows?: BackupModel[]) =>
  rows === undefined
    ? 'Inherit fallbacks'
    : rows.length
      ? rows.map((m) => modelTitle(m) + (m.endpoint ? ' · ' + m.endpoint : '')).join('\n')
      : 'No fallback'
export function Fallbacks({ data, protect, review }: Editor<'fallbacks'>) {
  const [entries, change] = useState(data.entries)
  const [reconcile, set] = useState(false)
  const dirty = changed(entries, data.entries) || reconcile
  useProtection(dirty, protect)
  const legacy = data.legacy
  const issue = entries.some((e) => !e.model.trim() || (!e.provider.trim() && !e.endpoint))
  return (
    <div className="setup-list">
      <p className="hint">
        Hermes tries these models in order when the main model fails. Each provider needs its own working
        sign-in.
      </p>
      {legacy && (
        <div className="setup-block">
          <strong>Older fallback · {modelTitle(legacy)}</strong>
          <p className="hint">
            Keep this model in the ordered list or remove its old setting. The old entry stays until you save.
          </p>
          {!reconcile && (
            <div className="setup-actions">
              <button
                className="secondary"
                onClick={() => {
                  if (
                    !entries.some(
                      (e) =>
                        e.model === legacy.model &&
                        e.provider === legacy.provider &&
                        e.endpoint === legacy.endpoint,
                    )
                  )
                    change([...entries, legacy])
                  set(true)
                }}
              >
                Keep in list
              </button>
              <button className="secondary danger" onClick={() => set(true)}>
                Retire old entry
              </button>
            </div>
          )}
        </div>
      )}
      <Chain entries={entries} change={(rows) => change(rows || [])} />
      {issue && <p className="hint">{uiText("Complete each model before saving.")}</p>}
      <button
        className="primary"
        disabled={!dirty || issue || (!!legacy && !reconcile)}
        onClick={() =>
          review(
            { area: 'fallbacks', entries, reconcile },
            chainText(entries) + (legacy ? '\nRemove the old fallback setting.' : ''),
            !!legacy || !entries.length,
          )
        }
      >
        Review fallbacks
      </button>
    </div>
  )
}

export function Defaults({ data, protect, review }: Editor<'delegation'>) {
  const [value, change] = useState(data)
  const original = data.limits,
    limits = value.limits
  const dirty = changed(data, value)
  useProtection(dirty, protect)
  const patch = (fields: Partial<DelegateDefaults>) => change({ ...value, ...fields })
  const fields = [
    ['max_concurrent_children', 'Concurrent subagents', 1],
    ['max_spawn_depth', 'Maximum depth', 1],
    ['max_iterations', 'Iterations per subagent', 1],
    ['child_timeout_seconds', 'Timeout in seconds', 0],
    ['max_summary_chars', 'Summary characters', 0],
    ['compression_threshold_tokens', 'Compress after tokens', 0],
  ] as const
  const invalid = fields.some(([key, , min]) =>
    limits[key] === null
      ? key !== 'max_iterations'
      : !Number.isInteger(limits[key]) || Number(limits[key]) < min,
  )
  const differences = fields
    .filter(([key]) => limits[key] !== original[key])
    .map(([key, label]) => label + ' · ' + (limits[key] ?? 'Inherit'))
  if (limits.inherit_mcp_toolsets !== original.inherit_mcp_toolsets)
    differences.push(limits.inherit_mcp_toolsets ? 'Inherit MCP tools' : 'Do not inherit MCP tools')
  if (limits.independent_completions !== original.independent_completions)
    differences.push(limits.independent_completions ? 'Report each completion' : 'Group completions')
  return (
    <div className="setup-list">
      <p className="hint">
        These defaults apply to the built-in subagent backend. A selected route can supply a different model.
      </p>
      <div className="setup-block">
        <Choice
          label={uiText("Subagent model")}
          value={value}
          clear="Follow the parent"
          change={(m) =>
            patch({ ...m, ...(m.provider === value.provider ? {} : { endpoint: '', protocol: '' }) })
          }
        />
        <Level choice={value} value={value.effort} change={(effort) => patch({ effort })} />
        <details>
          <summary>{uiText("Model endpoint")}</summary>
          <EndPoint value={value.endpoint} change={(endpoint) => patch({ endpoint })} />
          <Dropdown
            label={uiText("API mode")}
            list={protocols}
            value={value.protocol}
            change={(protocol) => patch({ protocol })}
          />
        </details>
      </div>
      <Chain inherited entries={value.fallbacks} change={(fallbacks) => patch({ fallbacks })} />
      <strong>{uiText("Limits")}</strong>
      <div className="setup-pair">
        {fields.map(([key, label, min]) => (
          <NumberField
            key={key}
            label={label}
            min={min}
            value={limits[key]}
            optional={key === 'max_iterations'}
            change={(n) =>
              patch({ limits: { ...limits, [key]: n ?? (key === 'max_iterations' ? null : undefined) } })
            }
          />
        ))}
      </div>
      <Check
        label={uiText("Inherit MCP tools")}
        value={limits.inherit_mcp_toolsets}
        change={(inherit_mcp_toolsets) => patch({ limits: { ...limits, inherit_mcp_toolsets } })}
      />
      <Check
        label={uiText("Report each completion")}
        value={limits.independent_completions}
        change={(independent_completions) => patch({ limits: { ...limits, independent_completions } })}
      />
      {invalid && <p className="hint">{uiText("Check the subagent limits.")}</p>}
      <button
        className="primary"
        disabled={!dirty || invalid}
        onClick={() =>
          review(
            { area: 'delegation', settings: value },
            [
              value.model ? modelTitle(value) : 'Follow the parent model',
              value.endpoint,
              value.protocol,
              value.effort,
              chainText(value.fallbacks),
              ...differences,
            ]
              .filter(Boolean)
              .join('\n'),
          )
        }
      >
        Review subagent defaults
      </button>
    </div>
  )
}
