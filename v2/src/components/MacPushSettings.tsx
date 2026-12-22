import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { useHQ, toast } from '../store'
import { Dialog, Feedback, Row, Toggle, useResource } from './ui'

export function MacPushSettings() {
  const locked = useHQ((s) => s.host?.readOnly)
  const online = useHQ((s) => s.status === 'online')
  const gateway = useHQ((s) => s.host?.gatewayName) || 'Local Hermes'
  const notifications = useHQ((s) => s.prefs.notifications)
  const [revision, refresh] = useState(0)
  const [review, confirm] = useState(false)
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
  if (!value) return <Feedback {...status} />
  const disabled = busy || (!value.enabled && (!online || locked || !notifications || value.pending))
  return (
    <>
      <Row
        detail={
          value.active
            ? 'Apple push is on for this gateway. Alerts outside the app hide names and message text.'
            : 'Receive private reply, approval and question alerts through Apple push.'
        }
        right={
          <Toggle
            label={uiText("Notify when closed")}
            on={value.enabled}
            disabled={disabled}
            change={(on) => (on ? confirm(true) : void set(false))}
          />
        }
      >
        {uiText("Notify when closed")}
      </Row>
      {(value.enabled || !!value.opened || !!value.unreadable) && (
        <Row detail={uiText("Push alerts clicked on this Mac since HQ started.")}>
          {value.opened} opened · {value.unreadable} unreadable
        </Row>
      )}
      {!!value.detail && (
        <p role="alert" className="agent-banner">
          {value.detail}
        </p>
      )}
      {value.pending && <Row action={!busy && online ? () => void set(false) : undefined}>{uiText("Retry removal")}</Row>}
      {value.enabled && !value.active && (
        <Row action={!busy && online && !locked && notifications ? () => void set(true) : undefined}>
          Reconnect notifications
        </Row>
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
              <button className="primary" disabled={disabled} onClick={() => void set(true)}>
                Enable push
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>
              Share this Mac’s push token with {gateway} so Apple can deliver alerts when HQ Bot is closed?
              The gateway encrypts chat details. Open an alert to review the conversation.
            </p>
          </div>
        </Dialog>
      )}
    </>
  )
}
