import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { useHQ, toast } from '../store'
import type { PushGatewayState } from '../../electron/macPushGateways'
import { Dialog, Feedback, Row, Toggle, useResource } from './ui'
import { openAddOns } from '../addOns'

const states: Record<PushGatewayState, string> = {
  sending: 'Sending alerts',
  off: 'Off',
  removing: 'Removal not confirmed',
  failed: 'Can’t confirm alerts',
  waiting: 'Waiting to connect',
  open: 'Open this gateway once to start',
  unsupported: 'Needs the push add-on',
  alertsOff: 'Alerts are off on this gateway',
  readOnly: 'This gateway is read-only',
  asleep: 'Asleep',
  shared: 'Covered by another sign-in at this address',
}

export function MacPushSettings() {
  const locked = useHQ((s) => s.host?.readOnly)
  const gateway = useHQ((s) => s.host?.gatewayName) || 'Local Hermes'
  const [revision, refresh] = useState(0)
  const [review, confirm] = useState(false)
  const [unsupported, explain] = useState(false)
  const [busy, setBusy] = useState(false)
  const status = useResource(() => window.hq.call('macPush', { action: 'status' }), [revision], true)
  useEffect(
    () =>
      window.hq.listen((event) => {
        if (event.kind === 'macPushChanged') refresh((n) => n + 1)
      }),
    [],
  )
  const value = status.value
  async function set(on: boolean) {
    if (busy) return
    setBusy(true)
    try {
      status.reloadWith(await window.hq.call('macPush', { action: on ? 'enable' : 'disable' }))
    } catch (e) {
      toast(e)
    } finally {
      confirm(false)
      setBusy(false)
    }
  }
  async function enable() {
    if (busy) return
    setBusy(true)
    try {
      const { supported } = await window.hq.call('macPush', { action: 'check' })
      if (supported) confirm(true)
      else explain(true)
    } catch (e) {
      toast(e)
    } finally {
      setBusy(false)
    }
  }
  if (!value) return <Feedback {...status} />
  const disabled = busy || (!value.on && (locked || !value.ready))
  const sending = value.gateways.filter((row) => row.state === 'sending').length
  const failing = value.on && value.gateways.some((row) => row.state === 'failed')
  return (
    <>
      <Row
        detail={sending
          ? uiText('Apple push is on. Alerts outside the app hide names and message text.')
          : uiText('Private reply, approval and question alerts through Apple push. Applies to all signed-in Hermes gateways on this Mac.')}
        right={
          <Toggle
            label={uiText("Notify when closed")}
            on={value.on}
            disabled={disabled}
            change={(on) => void (on ? enable() : set(false))}
          />
        }
      >
        {uiText("Notify when closed")}
      </Row>
      {value.on && (
        <Row right={<span className="muted">
          {uiText('%1$@ of %2$@').replace('%1$@', String(sending)).replace('%2$@', String(value.gateways.length))}
        </span>}>
          {uiText('Gateways sending alerts')}
        </Row>
      )}
      {(value.on || value.pending) && value.gateways.map((row) => (
        <Row key={row.id} detail={uiText(states[row.state])}>
          {row.id ? row.name : uiText('Local Hermes')}
        </Row>
      ))}
      {(value.on || !!value.opened || !!value.unreadable) && (
        <Row detail={uiText("Push alerts clicked on this Mac since HQ started.")}>
          {uiText('%1$@ opened · %2$@ unreadable').replace('%1$@', String(value.opened)).replace('%2$@', String(value.unreadable))}
        </Row>
      )}
      {!!value.detail && (
        <p role="alert" className="agent-banner">
          {uiText(value.detail)}
        </p>
      )}
      {value.pending && !value.on && <Row action={busy ? undefined : () => void set(false)}>{uiText("Retry removal")}</Row>}
      {value.partial && <Row action={busy || locked || !value.ready ? undefined : () => void enable()}>{uiText('Include every gateway')}</Row>}
      {failing && (
        <Row action={busy || locked ? undefined : () => void set(true)}>{uiText('Reconnect notifications')}</Row>
      )}
      {unsupported && (
        <Dialog
          label={uiText('Notify when closed')}
          header
          onClose={() => explain(false)}
          footer={
            <>
              <button className="secondary" onClick={() => explain(false)}>{uiText('Done')}</button>
              <button className="primary" data-focus disabled={locked} onClick={() => { explain(false); void openAddOns() }}>
                {uiText('Set Up the Add-on…')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>
              {uiText('%@ can’t send alerts to this Mac while HQ Bot is closed. Its push add-on is missing or isn’t set up for the Mac app yet.').replace('%@', () => gateway)}
            </p>
            <p>
              {uiText('Keep HQ Bot running and turn on “Check in the background” in Gateways to get alerts after you close this window.')}
            </p>
          </div>
        </Dialog>
      )}
      {review && (
        <Dialog
          label={uiText("Notify when closed")}
          header
          onClose={() => {
            if (!busy) confirm(false)
          }}
          footer={
            <>
              <button className="secondary" data-focus disabled={busy} onClick={() => confirm(false)}>
                {uiText("Cancel")}
              </button>
              <button className="primary" disabled={busy || locked} onClick={() => void set(true)}>
                {uiText('Enable push')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>
              {uiText('Share this Mac’s push token with these gateways, and any you sign in to later, so Apple can deliver alerts when HQ Bot is closed?')}
            </p>
            <ul>
              {value.gateways.map((row) => <li key={row.id}>{row.id ? row.name : uiText('Local Hermes')}</li>)}
            </ul>
            <p>
              {uiText('The gateway encrypts chat details. Open an alert to review the conversation.')}
            </p>
          </div>
        </Dialog>
      )}
    </>
  )
}
