import { uiText } from '../../shared/localization'
import { useEffect, useState } from 'react'
import { useHQ } from '../../store'
import { callUpdates, useHermesUpdates } from '../../hermesUpdates'
import { UpdateChanges, updateDetails, UpdateSteps, UpdateSummary } from '../HermesUpdate'
import { CommandOutput, UpdateCommand } from '../CommandOutput'
import { GatewayStatus } from './GatewayStatus'
import type { FeatureProps } from './AgentHub'
import type { Operation, Run, UpdateChange, UpdateChannel, updateActivity } from '../../../electron/maintenance'
import { Feedback, Row, Section, Select, useResource } from '../ui'

const labels = {
  'gateway-restart': 'Restart gateway',
  'hermes-update': 'Update Hermes',
  doctor: 'Run Doctor',
  'security-audit': 'Security audit',
  backup: 'Create backup',
}
// The saved file's name, as the iPhone app names the output page.
const outputs: Record<Operation, string> = {
  'gateway-restart': 'Gateway Restart', 'hermes-update': 'Update Output', doctor: 'Doctor',
  'security-audit': 'Security Audit', backup: 'Backup',
}
function ActiveWork({ work }: { work: Awaited<ReturnType<typeof updateActivity>> }) {
  if (!work) return <Row>{uiText("This gateway did not report active work.")}</Row>
  if (!work.count) return <Row>{uiText("No active work reported")}</Row>
  return <>
    <Row>{work.count === 1 ? '1 active task' : work.count + ' active tasks'}</Row>
    {work.labels.map((label, i) => <Row key={i}>{label}</Row>)}
    {work.count > work.labels.length && <Row>{uiText("Other tasks are also active.")}</Row>}
  </>
}

export function Maintenance({ profile, go }: { profile: string; go: FeatureProps['go'] }) {
  const locked = useHQ((s) => s.host?.readOnly)
  const [force, setForce] = useState(0)
  const check = useResource(() => window.hq.call('maintenanceCheck', { force: force > 0 }), [force])
  const last = useResource(() => window.hq.call('maintenanceReceipt', {}), [force])
  const [review, choose] = useState<Operation>()
  const [run, track] = useState<Run>()
  const [change, confirmChange] = useState<UpdateChange>()
  const [notice, announce] = useState('')
  const operation = run?.operation
  // The update under way on this gateway, wherever it was started. It ends by reading the version again.
  const { runs, own } = useHermesUpdates()
  const updating = runs.find((item) => item.gateway === own && (item.phase === 'working' || item.phase === 'ended'))
  useEffect(() => {
    if (own !== undefined) void callUpdates({ action: 'attach', gateway: own }).catch(() => {})
  }, [own])
  // While this page follows it, its end needs no notification.
  const watched = updating?.serial
  useEffect(() => {
    if (watched === undefined || own === undefined) return
    void callUpdates({ action: 'show', gateway: own }).catch(() => {})
    return () => { void callUpdates({ action: 'hide', gateway: own }).catch(() => {}) }
  }, [watched, own])
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const status = useResource(
    async () => (run ? { ...await window.hq.call('maintenanceStatus', run), run } : undefined),
    [run],
    true,
  )
  useEffect(() => {
    if (!operation || status.loading || (!status.value?.running && !status.error)) return
    const timer = setTimeout(status.reload, status.error ? 10000 : 3000)
    return () => clearTimeout(timer)
  }, [status.value, status.error, status.loading, operation])
  const v = check.value,
    r = status.value?.run === run ? status.value : undefined
  const update = r?.update
  const running = busy || (!!operation && (status.loading || !!r?.running || !!status.error))
  useEffect(() => {
    if (operation === 'hermes-update' && r && !r.running && !r.reason) last.reload()
  }, [operation, r?.running, r?.code, r?.reason])
  function reviewChange(value?: UpdateChange) {
    choose(undefined)
    fail('')
    announce('')
    confirmChange(value)
  }
  async function apply(value: UpdateChange) {
    if (locked || busy) return
    wait(true)
    reviewChange()
    try {
      const result = await window.hq.call('maintenanceChange', value)
      announce(result.action === 'channel' ? 'Hermes update channel changed.' :
        result.action === 'force' ? 'Hermes accepted the request to stop active work.' :
          result.pending ? 'Cancellation accepted. Waiting for Hermes to finish.' : 'Hermes update cancelled.')
    } catch (e) {
      fail(String(e))
    } finally {
      if (value.action === 'channel') setForce((i) => i + 1)
      else if (run) track({ ...run, actionId: value.actionId })
      wait(false)
    }
  }
  const currentChange = change && (change.action === 'channel'
    ? !running && v?.selectable && change.review === JSON.stringify(v)
    : change.actionId === update?.id && (change.action === 'cancel' ? update.canCancel :
      update.canForce && update.work?.revision === change.revision))
  const confirmation = change && !locked && (
    <Row
      detail={!currentChange ? 'The update changed. Review it again.' :
        change.action === 'channel' ? 'Use ' + change.channel + ' for all Bots on this gateway? This changes the source for future Hermes updates.' :
        change.action === 'cancel' ? 'Hermes will stop the update and finish any required cleanup.' :
        'This can interrupt the listed tasks and lose unfinished work. Hermes will continue updating.'}
      right={<>
        <button className="secondary" onClick={() => reviewChange()}>{uiText("Back")}</button>
        <button className={change.action === 'force' ? 'danger' : 'primary'} disabled={!currentChange || busy}
          onClick={() => void apply(change)}>
          {change.action === 'force' ? 'Stop work' : change.action === 'cancel' ? 'Cancel update' : 'Change channel'}
        </button>
      </>}
    >
      {change.action === 'force' ? 'Stop active work?' : change.action === 'cancel' ? 'Cancel this update?' : 'Change update channel?'}
    </Row>
  )
  async function start(operation: Operation) {
    if (locked || running) return
    wait(true)
    reviewChange()
    track(undefined)
    try {
      const launched = await window.hq.call('maintenanceRun', {
        operation,
        profile,
        review: operation === 'hermes-update' ? JSON.stringify(v) : undefined,
      })
      track(launched)
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <GatewayStatus tick={force} open={() => go('channels', 'catalog')} logs={() => go('system', 'logs')} />
      {updating && (
        <Section title={uiText("Hermes update")}
          action={updating.phase === 'ended' && <button className="secondary"
            onClick={() => void callUpdates({ action: 'dismiss', gateway: updating.gateway }).catch(() => {})}>{uiText("Done")}</button>}>
          <UpdateSummary run={updating} />
          {updating.steps.length > 1 && <UpdateSteps run={updating} />}
          {updating.end?.kind === 'cantUpdate' && updating.end.command && updating.end.command !== v?.command &&
            <UpdateCommand command={updating.end.command} />}
          {updating.phase === 'ended' && <CommandOutput title="Update Output" lines={updating.lines}
            details={updating.end?.kind === 'failed' ? updateDetails(updating) : undefined} />}
        </Section>
      )}
      <Section
        title={uiText("Gateway maintenance")}
        action={
          <button
            className="secondary"
            data-page-refresh
            disabled={check.loading || running}
            onClick={() => {
              reviewChange()
              setForce(force + 1)
            }}
          >
            {uiText("Refresh")}
          </button>
        }
      >
        <Feedback {...check} />
        {v && (
          <Row detail={[v.method, v.channel, v.message].filter(Boolean).join(' · ')}>
            {[
              'Hermes',
              v.version,
              v.available ? 'Update available' : v.known ? 'Up to date' : 'Version unavailable',
              v.target,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Row>
        )}
        {v?.available && !v.canApply && v.command && !v.offered && <UpdateCommand command={v.command} />}
        {v?.rollback && <Row>Updating moves Hermes back to {v.rollback}.</Row>}
        {v?.selectable && !locked && <Select
          label={uiText("Hermes update channel")}
          disabled={running || check.loading}
          value={change?.action === 'channel' ? change.channel : v.channel || ''}
          options={[...(!v.channel ? [['', 'Choose a channel'] as [string,string]] : []), ['stable',uiText("Stable")], ['canary',uiText("Canary")], ['main',uiText("Every commit")]]}
          change={(name) => reviewChange(!name || v.channel === name ? undefined :
            { action: 'channel', channel: name as UpdateChannel, review: JSON.stringify(v) })}
        />}
        {change?.action === 'channel' && confirmation}
        {locked ? (
          <Row>{uiText("Read-only gateway")}</Row>
        ) : (
          (Object.keys(labels) as Operation[]).map((op) => (
            <Row
              key={op}
              detail={op === 'hermes-update' ? 'All Bots on this gateway' : '@' + profile}
              right={
                <button
                  className="secondary"
                  aria-label={'Review ' + labels[op]}
                  disabled={running || (op === 'hermes-update' && !v?.canApply)}
                  onClick={() => {
                    reviewChange()
                    choose(op)
                  }}
                >
                  Review
                </button>
              }
            >
              {labels[op]}
            </Row>
          ))
        )}
        {review === 'hermes-update' && !locked && <ActiveWork work={v?.work} />}
        {review && !locked && (
          <Row
            detail={
              ({
                doctor: 'Run diagnostic checks for @' + profile + '?',
                'security-audit': 'Check the settings and skills of @' + profile + ' for risks?',
                backup: 'Save a backup for @' + profile + ' on the gateway computer? It may contain credentials, settings, memories, skills and chats.',
                'gateway-restart': 'Restart the gateway for @' + profile + '? Active work may be interrupted.',
                'hermes-update': 'Update Hermes for every Bot on this gateway? Connections and active work may be interrupted.',
              })[review]
            }
            right={
              <>
                <button className="secondary" onClick={() => choose(undefined)}>
                  {uiText("Cancel")}
                </button>
                <button className="primary" disabled={running} onClick={() => void start(review)}>
                  {uiText("Confirm")}
                </button>
              </>
            }
          >
            {labels[review]}
          </Row>
        )}
        {busy && <Row>{uiText("Requesting operation…")}</Row>}
        {notice && <Row><span role="status">{notice}</span></Row>}
        <Feedback loading={false} error={error} />
      </Section>
      {v?.available && <UpdateChanges commits={v.commits} />}
      <Section title={uiText("Operation status")}>
        <Select
          label={uiText("Check operation")}
          disabled={busy || !!r?.running}
          value={operation || ''}
          options={[
            ['', uiText("Choose operation")],
            ...Object.entries(labels).map(([k, v]): [string, string] => [k, v]),
          ]}
          change={(v) => {
            reviewChange()
            track(v ? { profile, operation: v as Operation } : undefined)
          }}
        />
        {operation && (
          <>
            <Feedback {...status} />
            {status.error && <Row action={status.reload}>{uiText("Check again after reconnecting")}</Row>}
            {r && (
              <>
                <Row
                  action={status.reload}
                  detail={[r.receipt.outcome, r.receipt.version, ...r.receipt.followup]
                    .filter(Boolean)
                    .join(' · ')}
                >
                  {r.reason || (update?.cancelling ? 'Cancelling update…' :
                    update?.cancelled ? 'Update cancelled' :
                    update?.waiting ? 'Waiting for active work' + (update.remaining === undefined ? '' : ' · up to ' + Math.ceil(update.remaining) + 's') :
                    r.running ? uiText("Running…") :
                    r.receipt.outcome && !['success', 'succeeded', 'updated'].includes(r.receipt.outcome.toLowerCase())
                      ? 'Update result · ' + r.receipt.outcome
                    : r.code === 0
                      ? uiText("Completed")
                      : r.code === undefined
                        ? uiText("Result unavailable")
                        : 'Stopped with code ' + r.code)}
                </Row>
                {r.receipt.stop && <p role="alert">{uiText(r.receipt.stop)}</p>}
                {update?.waiting && <ActiveWork work={update.work} />}
                {update?.id && !locked && !busy && !change && (update.canCancel || update.canForce) && (
                  <Row right={<>
                    {update.canCancel && <button className="secondary"
                      onClick={() => reviewChange({action:'cancel',actionId:update.id!})}>{uiText("Cancel update…")}</button>}
                    {update.canForce && <button className="secondary"
                      onClick={() => reviewChange({action:'force',actionId:update.id!,revision:update.work!.revision!})}>{uiText("Stop work…")}</button>}
                  </>}>{uiText("Update options")}</Row>
                )}
                {change && change.action !== 'channel' && confirmation}
                {r.lines.length > 0 && (
                  <CommandOutput title={outputs[operation]} lines={r.lines}
                    details={!r.running && r.code ? [uiText(labels[operation]), uiText('Stopped with code') + ' ' + r.code] : undefined} />
                )}
              </>
            )}
          </>
        )}
      </Section>
      <Section title={uiText("Last update receipt")}>
        <Feedback {...last} />
        {last.value && (
          <Row detail={[last.value.version, ...last.value.followup].filter(Boolean).join(' · ')}>
            {last.value.outcome || 'No receipt available'}
          </Row>
        )}
        {last.value?.stop && !r?.receipt.stop && <p>{uiText(last.value.stop)}</p>}
      </Section>
    </>
  )
}
