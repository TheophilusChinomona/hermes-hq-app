import { uiText } from '../../../shared/localization'
import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { errorText } from '../../../shared/identity'
import { hideModels } from '../../../shared/providerMenus'
import { type ModelEdit, type ModelSetupResult, type SetupArea } from '../../../shared/modelSetup'
import { get, pref, useHQ } from '../../../store'
import { Button, Feedback, Spinner, useResource } from '../../ui'
import type { FeatureProps } from '../AgentHub'
import { Catalog } from './Fields'
import { Helpers, MixtureEditor, Defaults, Fallbacks } from './Assignments'
import { Routing } from './Routing'
import type { Review } from './types'
import './models.css'

export default function ModelSetup(props: FeatureProps & { area: SetupArea }) {
  const { bot, area, protect, invalidate, leave } = props
  const id = bot.id
  const readOnly = useHQ((s) => s.host?.readOnly)
  const record = useResource(
    () => window.hq.call('modelSetup', { profile: id, action: 'load', area }),
    [id, area],
  )
  const catalog = useResource(
    () => window.hq.rpc(id, 'model.options', { include_unconfigured: false, picker_usage: false }),
    [id],
  )
  const [updated, store] = useState<ModelSetupResult>()
  const [status, inform] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [pending, approve] = useState<Review>()
  const [warning, confirm] = useState('')
  const [epoch, reset] = useState(0)
  const data = updated ?? record.value
  const box = useRef<HTMLElement>(null)
  const origin = useRef<HTMLElement | null>(null)
  const saving = useRef(false)
  function review(edit: ModelEdit, summary: string, destructive = false) {
    if (saving.current || area !== edit.area) return
    origin.current = document.activeElement as HTMLElement | null
    fail('')
    inform('')
    confirm('')
    approve({ edit, summary, destructive })
  }
  useEffect(() => {
    if (pending) box.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }, [pending])
  function back() {
    approve(undefined)
    confirm('')
    fail('')
    requestAnimationFrame(() => origin.current?.focus())
  }
  async function save() {
    if (!data || !pending || readOnly || saving.current || get().host?.readOnly) return
    wait(true)
    saving.current = true
    fail('')
    try {
      const result = await window.hq.call('modelSetup', {
        profile: id,
        action: 'save',
        edit: pending.edit,
        expected: data.revision,
      })
      if (result.confirmation && pending.edit.area === 'helpers') {
        confirm(result.warning || 'Confirm this model’s cost.')
        approve({ ...pending, edit: { ...pending.edit, confirmation: result.confirmation } })
        return
      }
      if (result.area !== area) throw Error('Check which Bot is open and refresh its settings.')
      if (pending.edit.area === 'mixture') {
        const saved = pending.edit.mixture.presets
        const previous = (data.data as ModelSetupResult<'mixture'>['data']).presets
        const enabled = saved
          .filter((r) => r.enabled && !previous.some((p) => p.name === r.name && p.enabled))
          .map((r) => r.name)
        if (enabled.length) {
          const p = get().prefs.providerPrefs
          pref({ providerPrefs: hideModels(p, 'moa', ['*', ...enabled], false) })
        }
        catalog.reload()
      }
      invalidate()
      store(result)
      approve(undefined)
      confirm('')
      reset((v) => v + 1)
      inform('Saved for ' + bot.name + ' and verified in Hermes.')
      requestAnimationFrame(() => box.current?.focus())
    } catch (e) {
      fail(errorText(e))
    } finally {
      saving.current = false
      wait(false)
    }
  }
  const child = { review, protect }
  return (
    <div className="model-setup">
      <div className="setup-line">
        <span className="hint">{readOnly ? uiText("Read-only gateway") : 'Shared with other devices using this Bot'}</span>
        <Button
          icon={RefreshCw}
          label={uiText("Reload model settings")}
          disabled={record.loading || busy}
          plain
          onClick={() =>
            leave(() => {
              store(undefined)
              inform('')
              back()
              reset((t) => t + 1)
              record.reload()
              catalog.reload()
            })
          }
        />
      </div>
      <Feedback {...record} />
      {catalog.error && <p className="hint">{uiText("The model menu could not load. Reload or enter model IDs.")}</p>}
      {status && (
        <p
          role="status"
          tabIndex={-1}
          ref={(node) => {
            box.current = node
          }}
          className="agent-banner"
        >
          {status}
        </p>
      )}
      {pending && (
        <div
          className="setup-block"
          ref={(node) => {
            box.current = node
          }}
        >
          <strong>Review changes for {bot.name}</strong>
          <p className="setup-summary">{pending.summary}</p>
          {warning && <p role="alert">{warning}</p>}
          {error && (
            <p className="danger" role="alert">
              {error}
            </p>
          )}
          <div className="setup-actions">
            <button className="secondary" disabled={busy} onClick={back}>
              Back to editing
            </button>
            <button
              className={pending.destructive ? 'secondary danger' : 'primary'}
              disabled={busy || !!readOnly}
              onClick={() => void save()}
            >
              {busy && <Spinner />}
              {readOnly ? 'Read-only' : warning ? 'Accept cost and save' : 'Save in Hermes'}
            </button>
          </div>
        </div>
      )}
      {data && (
        <Catalog.Provider value={catalog.value?.providers || []}>
          <fieldset disabled={busy} hidden={!!pending} key={epoch}>
            {area === 'helpers' ? (
              <Helpers data={data.data as ModelSetupResult<'helpers'>['data']} {...child} />
            ) : area === 'mixture' ? (
              <MixtureEditor data={data.data as ModelSetupResult<'mixture'>['data']} {...child} />
            ) : area === 'fallbacks' ? (
              <Fallbacks data={data.data as ModelSetupResult<'fallbacks'>['data']} {...child} />
            ) : area === 'delegation' ? (
              <Defaults data={data.data as ModelSetupResult<'delegation'>['data']} {...child} />
            ) : (
              <Routing data={data.data as ModelSetupResult<'routing'>['data']} {...child} leave={leave} />
            )}
          </fieldset>
        </Catalog.Provider>
      )}
    </div>
  )
}
