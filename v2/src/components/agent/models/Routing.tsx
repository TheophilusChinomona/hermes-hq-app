import { uiText } from '../../../shared/localization'
import { errorWords } from '../../../shared/errorWords'
import { useState } from 'react'
import { DelegationPlugin } from './DelegationPlugin'
import {
  needsDelegationPlugin,
  validName,
  protocols,
  tiers,
  type ModelRoute,
  type ProfileMap,
  type RouteMap,
  type Routes,
} from '../../../shared/modelSetup'
import { modelTitle } from '../../../shared/tileModels'
import { Row, Section } from '../../ui'
import { Chain, Check, Choice, Dropdown, EndPoint, Level, Ordering, Text, useProvider } from './Fields'
import { useProtection } from './Assignments'
import { RouteBrief } from './RouteBrief'
import type { Editor } from './types'

const names: Record<string, string> = {
  default: 'Default',
  model_map: 'Model routes',
  profile_routes: 'Profile routes',
}
function planTitle(name: string, data: Routes) {
  const row = data.backends.find((b) => b.name === name)
  return names[name] || row?.label || name
}
function Primary({
  names,
  current,
  change,
}: {
  names: string[]
  current: string
  change: (name: string) => void
}) {
  return (
    <label>
      {uiText('Default route')}
      <select
        className="field"
        aria-label={uiText('Default route')}
        value={current}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{uiText('No preference')}</option>
        {names.map((n, i) =>
          n.trim() ? (
            <option key={i} value={n}>
              {n}
            </option>
          ) : null,
        )}
      </select>
    </label>
  )
}
function Route({
  value,
  index,
  set,
  supported,
  profile,
}: {
  profile: string
  value: ModelRoute
  index: number
  set: (fields: Partial<ModelRoute>) => void
  supported: boolean
}) {
  const provider = useProvider(value)
  const caps = provider?.capabilities?.[value.model]
  const codex = ['codex', 'openai-codex'].includes(value.provider.toLowerCase())
  const fast = tiers.filter(
    (s) => s === value.speed || s === 'normal' || !s || !caps || (s === 'fast' ? caps.fast : caps.ultrafast),
  )
  return (
    <>
      <Text label={uiText('Route name')} value={value.name} change={(name) => set({ name })} />
      <Text
        label={uiText('When to use this route')}
        value={value.description}
        max={2048}
        change={(description) => set({ description })}
      />
      <Choice
        label={'Route model ' + (index + 1)}
        value={value}
        change={(m) =>
          set({
            ...m,
            ...(m.provider === value.provider ? {} : { endpoint: '', key: '', speed: '', protocol: '' }),
            daybreak: false,
          })
        }
      />
      <div className="setup-pair">
        <Level choice={value} value={value.effort} change={(effort) => set({ effort })} />
        <Dropdown
          label={uiText('Speed')}
          list={fast}
          value={value.speed}
          change={(speed) => set({ speed })}
        />
      </div>
      {(value.daybreak || (supported && codex && caps?.daybreak !== false)) && (
        <Check label="Daybreak" value={value.daybreak} change={(daybreak) => set({ daybreak })} />
      )}
      {value.daybreak && (!supported || !codex || caps?.daybreak === false) && (
        <p className="hint">
          This model or plugin cannot use Daybreak. Choose an eligible Codex model or switch it off.
        </p>
      )}
      <RouteBrief profile={profile} value={value} set={set} />
      <details>
        <summary>{uiText('Endpoint and credentials')}</summary>
        <div className="setup-list">
          <EndPoint value={value.endpoint} change={(endpoint) => set({ endpoint, key: '' })} />
          <Dropdown
            label={uiText('API mode')}
            value={value.protocol}
            list={protocols}
            change={(protocol) => set({ protocol })}
          />
          {value.credential && (
            <Check
              label={uiText('Clear saved key')}
              value={!!value.clearKey}
              change={(clearKey) => set({ clearKey, key: '' })}
            />
          )}
          {!value.clearKey && (
            <Text
              label={value.credential ? 'Replace saved key' : uiText('API key')}
              secret
              value={value.key}
              max={8192}
              placeholder={value.credential ? 'Keep saved key' : uiText('Optional')}
              change={(key) => set({ key })}
            />
          )}
        </div>
      </details>
      <details>
        <summary>
          {value.fallbacks === undefined
            ? 'Inherit subagent fallbacks'
            : value.fallbacks.length
              ? value.fallbacks.length + ' fallback models'
              : 'No fallbacks'}
        </summary>
        <Chain inherited entries={value.fallbacks} change={(fallbacks) => set({ fallbacks })} />
      </details>
    </>
  )
}
function ModelRoutes({ data, review, protect, profile }: Editor<'routing'> & { profile: string }) {
  const [map, edit] = useState<RouteMap>(data.models)
  const { options } = map
  const dirty = JSON.stringify(map) !== JSON.stringify(data.models)
  useProtection(dirty, protect)
  const supported = !!data.backends.find((b) => b.name === 'model_map')?.keys.includes('daybreak')
  const names = options.map((r) => r.name.trim())
  function set(options: ModelRoute[], name = map.default) {
    edit({ options, default: options.some((r) => r.name === name) ? name : '' })
  }
  const error =
    names.some((n) => !n) || new Set(names).size !== names.length
      ? 'Give every route a different name.'
      : options.some((o) => !o.description.trim() || !o.model.trim() || (!o.provider.trim() && !o.endpoint))
        ? 'Add a description and a model to each route.'
        : ''
  function preview() {
    const missing = data.models.options.filter((row) => !options.some((o) => o.original === row.name))
    const summary = options
      .map((o, i) =>
        [
          i + 1 + '. ' + o.name + (map.default === o.name ? ' · Default' : ''),
          o.description,
          modelTitle(o),
          o.endpoint,
          o.speed,
          o.effort,
          o.daybreak ? 'Daybreak' : '',
          o.instructions && 'Instructions: ' + o.instructions,
          o.toolsets?.length ? 'Only these tools: ' + o.toolsets.join(', ') : '',
          o.key ? 'Set a new API key' : o.clearKey ? 'Clear saved key' : '',
          o.fallbacks === undefined
            ? 'Inherit fallbacks'
            : o.fallbacks.map((m) => modelTitle(m)).join(', ') || 'No fallback',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n\n')
    review(
      { area: 'routing', part: 'models', map },
      summary + (missing.length ? '\nRemove ' + missing.map((r) => r.name).join(', ') : ''),
      !!missing.length,
    )
  }
  return (
    <div className="setup-list">
      <p className="hint">
        The Bot uses each description to choose a route. Editing a route leaves the active backend in place.
      </p>
      {options.map((row, i) => {
        const patch = (v: Partial<ModelRoute>) =>
          set(
            options.map((old, n) => (n === i ? { ...row, ...v } : old)),
            v.name !== undefined && !!row.name && row.name === map.default ? v.name : map.default,
          )
        return (
          <div className="setup-block" key={row.original || 'new-' + i}>
            <div className="setup-line">
              <strong>Route {i + 1}</strong>
              <Ordering label={'route ' + (i + 1)} rows={options} index={i} change={(rows) => set(rows)} />
            </div>
            <Route profile={profile} value={row} index={i} supported={supported} set={patch} />
          </div>
        )
      })}
      <button
        className="secondary"
        onClick={() =>
          set([
            ...options,
            {
              name: '',
              description: '',
              provider: '',
              model: '',
              endpoint: '',
              protocol: '',
              effort: '',
              speed: '',
              daybreak: false,
            },
          ])
        }
      >
        Add model route
      </button>
      <Primary
        names={options.map((o) => o.name)}
        current={map.default}
        change={(name) => set(options, name)}
      />
      {error && <p className="hint">{errorWords(error)}</p>}
      <button className="primary" disabled={!dirty || !!error} onClick={preview}>
        Review model routes
      </button>
    </div>
  )
}
function TeamRoutes({ data, protect, review }: Editor<'routing'>) {
  const [map, edit] = useState<ProfileMap>(data.team)
  const { profiles } = map
  const dirty = JSON.stringify(map) !== JSON.stringify(data.team)
  useProtection(dirty, protect)
  function set(profiles: ProfileMap['profiles']) {
    edit({ profiles, default: profiles.some((r) => r.name === map.default) ? map.default : '' })
  }
  const missing = profiles.some((r) => !data.profiles.includes(r.name))
  const removed = data.team.profiles.filter((p) => !profiles.some((row) => row.name === p.name))
  return (
    <div className="setup-list">
      <p className="hint">{uiText('Choose the Bot profiles that may receive delegated work.')}</p>
      {profiles.map((p, i) => (
        <div className="setup-block" key={p.name}>
          <div className="setup-line">
            <strong>
              {p.name}
              {data.profiles.includes(p.name) ? '' : ' · Unavailable'}
            </strong>
            <Ordering label={p.name} rows={profiles} index={i} change={set} />
          </div>
          <Text
            label={'When to use ' + p.name}
            value={p.description}
            max={2048}
            change={(description) => set(profiles.map((item) => (item === p ? { ...p, description } : item)))}
          />
        </div>
      ))}
      <label>
        {uiText('Add profile')}
        <select
          className="field"
          aria-label={uiText('Add profile')}
          value=""
          onChange={(e) => set([...profiles, { name: e.target.value, description: '' }])}
        >
          <option value="" disabled>
            Choose a profile
          </option>
          {data.profiles
            .filter((n) => !profiles.some((r) => r.name === n))
            .map((n) => (
              <option key={n}>{n}</option>
            ))}
        </select>
      </label>
      <Primary
        names={profiles.map((p) => p.name)}
        current={map.default}
        change={(name) => edit({ ...map, default: name })}
      />
      {missing && <p className="hint">{uiText('Remove unavailable profiles before saving.')}</p>}
      <button
        className="primary"
        disabled={!dirty || missing}
        onClick={() =>
          review(
            { area: 'routing', part: 'team', map },
            profiles
              .map(
                (p) =>
                  p.name +
                  (map.default === p.name ? ' · Default' : '') +
                  (p.description ? ' · ' + p.description : ''),
              )
              .join('\n') + (removed.length ? '\nRemove ' + removed.map((r) => r.name).join(', ') : ''),
            !!removed.length,
          )
        }
      >
        Review profile routes
      </button>
    </div>
  )
}

function Presets({ data, protect, review }: Editor<'routing'>) {
  const presets = data.presets!
  const [title, type] = useState('')
  const [rename, choose] = useState('')
  const [overwrite, allow] = useState(false)
  const name = title.trim(),
    existing = presets.names.includes(name)
  useProtection(!!title || !!rename, protect)
  return (
    <div className="setup-list">
      <p className="hint">
        {uiText('A preset saves the current subagent settings and routing rules for this Bot.')}
      </p>
      <div className="setup-block">
        <Text
          label={rename ? 'New name for ' + rename : 'Routing preset name'}
          value={title}
          max={64}
          change={(s) => {
            type(s)
            allow(false)
          }}
        />
        {name && !validName(name) && (
          <p className="hint">
            Start with a letter or number. Use letters, numbers, dots, dashes or underscores.
          </p>
        )}
        {!rename && existing && <Check label={'Replace ' + name} value={overwrite} change={allow} />}
        {rename ? (
          <div className="setup-actions">
            <button
              className="secondary"
              onClick={() => {
                choose('')
                type('')
              }}
            >
              {uiText('Cancel')}
            </button>
            <button
              className="primary"
              disabled={!validName(name) || existing}
              onClick={() =>
                review(
                  { area: 'routing', part: 'presets', operation: 'rename', name: rename, newName: name },
                  'Rename ' + rename + ' to ' + name + '.',
                )
              }
            >
              Review new name
            </button>
          </div>
        ) : (
          <button
            className="primary"
            disabled={!validName(name) || (existing && !overwrite)}
            onClick={() =>
              review(
                {
                  area: 'routing',
                  part: 'presets',
                  operation: 'save',
                  overwrite: existing && overwrite,
                  name,
                },
                existing
                  ? 'Replace ' + name + ' with the current subagent settings?'
                  : 'Save the current subagent settings as ' + name + '.',
                existing,
              )
            }
          >
            Review preset
          </button>
        )}
      </div>
      {presets.names.map((id) => (
        <div className="setup-block" key={id}>
          <strong>
            {id}
            {presets.active === id ? ' · Active' : ''}
          </strong>
          <div className="setup-actions">
            <button
              className="secondary"
              disabled={!!rename || !!title}
              onClick={() =>
                review(
                  { area: 'routing', part: 'presets', operation: 'use', name: id },
                  'Replace the current subagent settings with ' + id + '?',
                  true,
                )
              }
            >
              {uiText('Apply')}
            </button>
            <button
              className="secondary"
              disabled={!!rename || !!title}
              onClick={() => {
                choose(id)
                type(id)
                allow(false)
              }}
            >
              {uiText('Rename')}
            </button>
            <button
              className="secondary danger"
              disabled={!!rename || !!title}
              onClick={() =>
                review(
                  { area: 'routing', part: 'presets', operation: 'delete', name: id },
                  'Delete ' + id + ' from the saved presets?',
                  true,
                )
              }
            >
              {uiText('Delete')}
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
export function Routing(
  props: Editor<'routing'> & { leave: (action: () => void) => void; profile: string; reload: () => void },
) {
  const { data, review, leave, profile, reload } = props
  const [open, choose] = useState<'models' | 'team' | 'presets'>()
  if (open)
    return (
      <div className="setup-list">
        <div className="setup-line">
          <strong>
            {open === 'models' ? 'Model routes' : open === 'team' ? 'Profile routes' : 'Routing presets'}
          </strong>
          <button className="secondary" onClick={() => leave(() => choose(undefined))}>
            All routing settings
          </button>
        </div>
        {open === 'models' ? (
          <ModelRoutes {...props} />
        ) : open === 'team' ? (
          <TeamRoutes {...props} />
        ) : (
          <Presets {...props} />
        )}
      </div>
    )
  const configured = planTitle(data.backend, data)
  const available = data.backends.filter((b) => b.name !== 'default')
  return (
    <>
      {data.blocked && (
        <p role="alert" className="hint">
          {data.blocked}
        </p>
      )}
      <Section title={uiText('Active backend')}>
        <Row
          right={data.backend === 'default' ? <small>{uiText('Selected')}</small> : undefined}
          detail={uiText('Use the built-in subagent defaults')}
          action={
            data.backend === 'default'
              ? undefined
              : () =>
                  review(
                    { area: 'routing', part: 'backend', backend: 'default' },
                    'Restore Default in place of ' + configured + '?',
                  )
          }
        >
          {uiText('Default')}
        </Row>
        {available.map((b) => (
          <Row
            key={b.name}
            detail={(b.available ? b.summary : b.reason || 'Unavailable') || undefined}
            right={data.backend === b.name ? <small>{uiText('Selected')}</small> : undefined}
            action={
              !b.available || data.backend === b.name
                ? undefined
                : () =>
                    review(
                      { area: 'routing', part: 'backend', backend: b.name },
                      'Use ' + planTitle(b.name, data) + ' in place of ' + configured + '?',
                    )
            }
          >
            {planTitle(b.name, data)}
          </Row>
        ))}
      </Section>
      {!data.legacy && (
        <Section title={uiText('Routing rules')}>
          {available.some((b) => b.name === 'model_map') && (
            <Row action={() => choose('models')} detail={data.models.default || 'Choose models by task'}>
              Edit model routes
            </Row>
          )}
          {available.some((b) => b.name === 'profile_routes') && (
            <Row action={() => choose('team')} detail={data.team.default || 'Delegate by Bot profile'}>
              Edit profile routes
            </Row>
          )}
          {data.presets && (
            <Row
              action={() => choose('presets')}
              detail={data.presets.active || 'Save or restore routing rules'}
            >
              Routing presets
            </Row>
          )}
          {!data.presets && !available.some((b) => ['model_map', 'profile_routes'].includes(b.name)) && (
            <Row>{uiText('Model routes and Profile routes come from the Advanced Delegation plugin.')}</Row>
          )}
        </Section>
      )}
      {needsDelegationPlugin(data) && <DelegationPlugin data={data} profile={profile} reload={reload} />}
      {data.legacy && (
        <p className="hint">{uiText('Update Hermes to configure plugin routes and presets.')}</p>
      )}
    </>
  )
}
