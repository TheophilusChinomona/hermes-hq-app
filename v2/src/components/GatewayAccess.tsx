import { computerText } from '../computerText'
import { useEffect, useId, useState } from 'react'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { Dialog, Feedback, Row, useResource } from './ui'
import { Field } from './GatewaySignIn'

/** Whether this window's gateway sends a Cloudflare Access service token, and a form to change or remove it. */
export function GatewayAccessRow({
  claw,
  on,
  host,
  changed,
}: {
  claw: boolean
  on: boolean
  host: string
  changed: () => void
}) {
  const [open, show] = useState(false)
  return (
    <>
      <Row
        className="gateway-description"
        label={'Cloudflare Access'}
        detail={uiText('Sends a service token with every request to this gateway.')}
        right={<small>{uiText(on ? 'On' : 'Off')}</small>}
        action={() => show(true)}
      >
        Cloudflare Access
      </Row>
      {open && (
        <AccessForm
          claw={claw}
          on={on}
          host={host}
          close={(saved) => {
            show(false)
            if (saved) changed()
          }}
        />
      )}
    </>
  )
}
function AccessForm({
  claw,
  on,
  host,
  close,
}: {
  claw: boolean
  on: boolean
  host: string
  close: (saved?: boolean) => void
}) {
  const form = useId()
  const saved = useResource(() => window.hq.call('gatewayAccess', {}), [])
  const [client, setClient] = useState('')
  const [secret, setSecret] = useState('')
  const [pending, wait] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    if (saved.value?.client) setClient(saved.value.client)
  }, [saved.value])
  async function save(access: { client: string; secret?: string } | null) {
    if (pending) return
    wait(true)
    fail('')
    try {
      await window.hq.call('gatewayAccess', { access })
      close(true)
    } catch (e) {
      fail(errorText(e))
      wait(false)
    }
  }
  // Half a token opens nothing. A saved secret stays when only the client ID changes.
  const kept = on && !!saved.value?.client
  const ready = !!client.trim() && (!!secret.trim() || (kept && client.trim() !== saved.value?.client))
  return (
    <Dialog
      label="Cloudflare Access"
      header
      className="gateways-dialog"
      onClose={() => {
        if (!pending) close()
      }}
      footer={
        <>
          {on && (
            <button className="secondary danger" disabled={pending} onClick={() => void save(null)}>
              {uiText('Remove')}
            </button>
          )}
          <button className="secondary" disabled={pending} onClick={() => close()}>
            {uiText('Cancel')}
          </button>
          <button className="primary" type="submit" form={form} disabled={pending || !ready}>
            {uiText('Save')}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <p className="gateway-instructions">
          {computerText(
            claw
              ? 'A service token from Cloudflare Zero Trust, for an OpenClaw gateway behind Cloudflare Access. HQ saves it encrypted on this Mac and sends it only to %@.'
              : 'A service token from Cloudflare Zero Trust, for a Hermes behind Cloudflare Access. HQ saves it encrypted on this Mac and sends it only to %@.',
          ).replace('%@', () => host)}
        </p>
        {on && saved.error ? (
          <Feedback {...saved} />
        ) : (
          <form
            id={form}
            onSubmit={(event) => {
              event.preventDefault()
              if (ready) void save({ client: client.trim(), secret: secret.trim() || undefined })
            }}
          >
            <Field
              label={uiText('Access client ID')}
              data-focus
              maxLength={512}
              value={client}
              change={setClient}
            />
            <Field
              label={uiText('Access client secret')}
              type="password"
              maxLength={8192}
              value={secret}
              change={setSecret}
              required={!kept}
              placeholder={on ? uiText('Saved · type to replace') : undefined}
            />
          </form>
        )}
        <p className="hint">{uiText('HQ reconnects to this gateway after you save.')}</p>
        {error && (
          <p className="error" role="alert">
            {uiText(error)}
          </p>
        )}
      </div>
    </Dialog>
  )
}
