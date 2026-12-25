import { useEffect, useState } from 'react'
import { fillWords } from '../../shared/hermesUpdate'
import { errorText } from '../../shared/identity'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import {
  forgetProvider,
  managedProviders,
  providerOff,
  removal,
  removalCounts,
  shownModels,
  turnProviders,
  type ManagedProvider,
} from '../../shared/managedProviders'
import { get, pref, useHQ } from '../../store'
import { Dialog, Feedback, Row, Section, Spinner, Toggle, useResource } from '../ui'

async function read(profile: string) {
  // One list a gateway can't give never hides the others.
  const failed: string[] = []
  const or = <T,>(call: Promise<T>, empty: T) =>
    call.catch((error) => {
      failed.push(errorText(error))
      return empty
    })
  const [catalog, endpoints, env, pool, accounts] = await Promise.all([
    or(
      window.hq
        .rpc(profile, 'model.options', { include_unconfigured: false, picker_usage: false })
        .then((answer) => answer.providers ?? []),
      undefined,
    ),
    or(window.hq.call('endpoints', { profile }), []),
    or(window.hq.call('agentKeys', { profile }), undefined),
    or(window.hq.call('providerPool', { profile }), []),
    or(
      window.hq.call('providerSignIn', { profile, action: 'list' }).then((answer) => answer.cards ?? []),
      [],
    ),
  ])
  if (failed.length === 5) throw Error(failed[0])
  return {
    catalog: catalog ?? [],
    unlisted: !catalog,
    endpoints,
    fields: env?.shared ? [] : (env?.fields ?? []),
    pool,
    accounts,
  }
}
/** Takes one provider away. Each step reads the current list first, since the one before may have changed it. */
async function take(profile: string, row: ManagedProvider) {
  const plan = removal(row)
  if (!plan) return
  if (plan.endpoint) {
    const before = (await window.hq.call('endpoints', { profile })).find(
      (item) => item.id === plan.endpoint!.id,
    )
    if (before) await window.hq.call('changeEndpoint', { profile, before, action: 'delete' })
    return
  }
  for (const key of plan.keys) {
    const { revision, fields } = await window.hq.call('agentKeys', { profile })
    if (fields.find((field) => field.key === key)?.present)
      await window.hq.call('agentKeys', { profile, edit: { action: 'remove', key, confirm: key, revision } })
  }
  for (const entry of plan.pool) {
    const now = (await window.hq.call('providerPool', { profile })).find(
      (item) => item.provider === entry.provider && item.id === entry.id && item.manual,
    )
    if (now)
      await window.hq.call('providerPool', {
        profile,
        edit: { kind: 'remove', provider: now.provider, id: now.id, index: now.index },
      })
  }
  if (plan.account) {
    const card = (await window.hq.call('providerSignIn', { profile, action: 'list' })).cards?.find(
      (item) => item.id === plan.account!.id,
    )
    if (card?.canDisconnect)
      await window.hq.call('providerSignIn', {
        profile,
        action: 'sign_out',
        provider: card.id,
        version: card.version,
      })
  }
}
const some = (one: string, many: string, count: number) =>
  count ? [fillWords(uiText(count === 1 ? one : many), String(count))] : []

/** Every provider of this Bot, with its switch in the model menus. Select turns several off, on, or removes them. */
export function ManagedProviders({
  profile,
  name,
  disabled,
  tick,
  busy: hold,
  changed,
}: {
  profile: string
  name: string
  disabled: boolean
  /** Rises when an account on this page changed. */
  tick: number
  busy: (on: boolean) => void
  changed: () => void
}) {
  const prefs = useHQ((s) => s.prefs.providerPrefs)
  const locked = useHQ((s) => !!s.host?.readOnly)
  const list = useResource(() => read(profile), [profile, tick], true)
  const [selecting, select] = useState(false)
  const [picked, pick] = useState<string[]>([])
  const [asking, ask] = useState(false)
  const [removing, remove] = useState<string>()
  const [error, fail] = useState('')
  const rows = list.value ? managedProviders(list.value, prefs) : []
  const chosen = rows.filter((row) => picked.includes(row.id))
  const working = removing !== undefined
  useEffect(() => {
    hold(working || asking)
    return () => hold(false)
  }, [working, asking])
  function finish() {
    select(false)
    pick([])
    ask(false)
  }
  const turn = (ids: string[], off: boolean) =>
    pref({ providerPrefs: turnProviders(get().prefs.providerPrefs, ids, off) })
  async function removeChosen() {
    ask(false)
    fail('')
    const refused: string[] = []
    let why = ''
    const gone: string[] = []
    for (const row of chosen) {
      if (!removal(row)) continue
      remove(row.name)
      try {
        await take(profile, row)
        gone.push(row.id)
      } catch (e) {
        refused.push(row.name)
        why ||= errorText(e)
      }
    }
    const kept = chosen.filter((row) => !removal(row)).map((row) => row.id)
    if (kept.length) turn(kept, true)
    const left = await read(profile).catch(() => undefined)
    if (left) {
      const here = new Set(managedProviders(left, {}).map((row) => row.id))
      const forget = gone.filter((id) => !here.has(id))
      if (forget.length) pref({ providerPrefs: forget.reduce(forgetProvider, get().prefs.providerPrefs) })
      list.reloadWith(left)
    }
    remove(undefined)
    finish()
    changed()
    if (refused.length) fail(fillWords(uiText('Couldn’t remove %1$@. %2$@'), refused.join(', '), uiText(why)))
  }
  const counts = removalCounts(chosen)
  const gone = [
    ...some('1 key is removed from the gateway', '%@ keys are removed from the gateway', counts.keys),
    ...some('Hermes signs out of 1 account', 'Hermes signs out of %@ accounts', counts.accounts),
    ...some('1 of your own providers is deleted', '%@ of your own providers are deleted', counts.endpoints),
  ]
  const all = chosen.length === rows.length
  return (
    <>
      <Section
        title={fillWords(uiText('Providers for %@'), name)}
        action={
          !locked &&
          rows.length > 1 && (
            <button
              type="button"
              className="link"
              disabled={working || disabled}
              onClick={() => (selecting ? finish() : select(true))}
            >
              {uiText(selecting ? 'Done' : 'Select')}
            </button>
          )
        }
      >
        {(!list.value || list.error) && <Feedback {...list} />}
        {selecting && (
          <div className="provider-select" role="group" aria-label={uiText('Selected providers')}>
            <strong role="status">
              {chosen.length
                ? fillWords(uiText('%@ Selected'), String(chosen.length))
                : uiText('Select Providers')}
            </strong>
            <button
              type="button"
              className="link"
              disabled={working}
              onClick={() => pick(all ? [] : rows.map((row) => row.id))}
            >
              {uiText(all ? 'Deselect All' : 'Select All')}
            </button>
            <span>
              <button
                type="button"
                className="primary"
                disabled={working || !chosen.some((row) => !providerOff(prefs, row.id))}
                onClick={() => {
                  turn(picked, true)
                  finish()
                }}
              >
                {uiText('Turn Off')}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={working || !chosen.some((row) => providerOff(prefs, row.id))}
                onClick={() => {
                  turn(picked, false)
                  finish()
                }}
              >
                {uiText('Turn On')}
              </button>
              <button
                type="button"
                className="secondary danger"
                disabled={working || !chosen.length}
                onClick={() => ask(true)}
              >
                {uiText('Remove…')}
              </button>
            </span>
          </div>
        )}
        {working && (
          <Row leading={<Spinner size={17} />}>
            <span role="status">{fillWords(uiText('Removing %@…'), removing)}</span>
          </Row>
        )}
        {rows.map((row) => {
          const off = providerOff(prefs, row.id)
          const { shown, all: total } = shownModels(row, list.value!.catalog, prefs)
          const models = off
            ? uiText('Off')
            : list.value!.unlisted
              ? ''
              : !total
                ? uiText('No models')
                : shown === total
                  ? fillWords(uiText(total === 1 ? '1 model' : '%@ models'), String(total))
                  : fillWords(uiText('%1$@ of %2$@ models'), String(shown), String(total))
          const how = [
            row.endpoint && uiText('Your endpoint'),
            row.keys.length > 0 && uiText('Key saved'),
            row.account && uiText('Signed in'),
            row.pool.length > 1 && fillWords(uiText('%@ accounts'), String(row.pool.length)),
          ].filter(Boolean)
          const detail = [models, ...how].filter(Boolean).join(' · ')
          return selecting ? (
            <label className="row provider-pick" key={row.id}>
              <input
                type="checkbox"
                checked={picked.includes(row.id)}
                disabled={working}
                onChange={(e) =>
                  pick((ids) => (e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id)))
                }
              />
              <span className="row-body">
                <span>{row.name}</span>
                <small>{detail}</small>
              </span>
            </label>
          ) : (
            <Row
              key={row.id}
              detail={detail}
              right={
                <Toggle
                  label={fillWords(uiText('%@ in model menus'), row.name)}
                  on={!off}
                  disabled={locked || working}
                  change={(on) => turn([row.id], !on)}
                />
              }
            >
              {row.name}
            </Row>
          )
        })}
        {list.value && !rows.length && <Row>{uiText('No providers are set up for this Bot.')}</Row>}
        {list.value?.unlisted && (
          <p className="error" role="alert">
            {uiText('Couldn’t load this Bot’s model list, so some providers may be missing.')}
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {errorWords(error)}
          </p>
        )}
        {asking && (
          <Dialog
            header
            label={
              !counts.providers
                ? uiText('Can’t Remove These')
                : counts.providers === 1
                  ? uiText('Remove 1 Provider?')
                  : fillWords(uiText('Remove %@ Providers?'), String(counts.providers))
            }
            onClose={() => ask(false)}
            footer={
              <>
                <button className="secondary" data-focus onClick={() => ask(false)}>
                  {uiText('Cancel')}
                </button>
                {counts.providers ? (
                  <button className="secondary danger" onClick={() => void removeChosen()}>
                    {uiText('Remove')}
                  </button>
                ) : (
                  <button
                    className="primary"
                    onClick={() => {
                      turn(picked, true)
                      finish()
                    }}
                  >
                    {uiText('Turn Off')}
                  </button>
                )}
              </>
            }
          >
            <div className="dialog-body">
              {counts.providers ? (
                <>
                  <p>
                    {chosen
                      .filter(removal)
                      .map((row) => row.name)
                      .join(', ')}
                  </p>
                  <p>{gone.join(' · ')}</p>
                  <p>
                    {uiText(
                      'Bots that use them stop working until you add them again. Keys stay valid at the provider.',
                    )}
                  </p>
                  {counts.kept > 0 && (
                    <p>
                      {fillWords(
                        uiText(
                          counts.kept === 1
                            ? '1 can’t be removed here and is turned off instead.'
                            : '%@ can’t be removed here and are turned off instead.',
                        ),
                        String(counts.kept),
                      )}
                    </p>
                  )}
                </>
              ) : (
                <p>
                  {uiText(
                    'Hermes sets them up itself, so there is nothing here to remove. Turn them off to keep them out of your model menus.',
                  )}
                </p>
              )}
            </div>
          </Dialog>
        )}
      </Section>
      <p className="settings-note">
        {uiText('A provider switched off leaves every model menu. Its key stays on the gateway.')}
      </p>
    </>
  )
}
