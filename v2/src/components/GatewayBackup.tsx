import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { Download, Upload, RotateCcw } from 'lucide-react'
import type { GatewayBackupRequest, GatewayBackupReview } from '../shared/gatewayBackup'
import { errorText } from '../shared/identity'
import { useHQ } from '../store'
import { Dialog, Row, Section, Toggle } from './ui'
import type { FeatureProps } from './agent/AgentHub'

export function GatewayBackup({ bot, invalidate, leave }: FeatureProps) {
  const [visible, show] = useState(false)
  const [review, setReview] = useState<GatewayBackupReview>()
  const [status, tell] = useState('')
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [acceptSensitive, trust] = useState(false)
  const [confirmToolRemoval, allowRemoval] = useState(false)
  const host = useHQ((s) => s.host)
  const readOnly = host?.readOnly
  const profile = bot.id
  const target = bot.name + ' · ' + (host?.gatewayName || 'Local Hermes')
  const cancel = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const running = useRef(false)
  useEffect(() => {
    if (review) cancel.current?.focus()
    if (body.current) body.current.scrollTop = 0
  }, [review, status])
  useEffect(
    () => () => {
      if (review)
        void window.hq
          .call('gatewayBackup', { profile, action: 'discard', token: review.token })
          .catch(() => {})
    },
    [profile, review],
  )
  function close() {
    if (running.current) return
    show(false)
    setReview(undefined)
    fail('')
    tell('')
  }
  async function run(q: GatewayBackupRequest) {
    if (running.current || (readOnly && q.action !== 'export')) return
    running.current = true
    wait(true)
    fail('')
    tell('')
    try {
      const result = await window.hq.call('gatewayBackup', q)
      if (q.action === 'apply') invalidate()
      setReview(result.review)
      tell(result.status || '')
      trust(false)
      allowRemoval(false)
    } catch (e) {
      if (q.action === 'apply') {
        setReview(undefined)
        invalidate()
      }
      fail(errorText(e))
    } finally {
      running.current = false
      wait(false)
    }
  }
  const disabled =
    busy ||
    readOnly ||
    (!!review?.removeTools.length && !confirmToolRemoval) ||
    (!!review?.sensitive.length && !acceptSensitive)
  const reset = review?.mode === 'defaults'
  return (
    <>
      <Row label={uiText("Gateway settings backup")} detail={target} action={() => leave(() => show(true))}>
        {uiText("Gateway settings backup")}
      </Row>
      {visible && (
        <Dialog
          header
          label={uiText("Gateway settings backup")}
          onClose={close}
          footer={
            review && (
              <>
                <button
                  ref={cancel}
                  className="secondary"
                  disabled={busy}
                  onClick={() => setReview(undefined)}
                >
                  {uiText("Cancel")}
                </button>
                <button
                  className={reset || review.removeTools.length ? 'secondary danger' : 'primary'}
                  disabled={disabled}
                  onClick={() =>
                    void run({
                      profile,
                      action: 'apply',
                      token: review.token,
                      acceptSensitive,
                      confirmToolRemoval,
                    })
                  }
                >
                  {reset ? uiText("Reset to defaults") : uiText("Import settings")}
                </button>
              </>
            )
          }
        >
          <div className="dialog-body" ref={body}>
            <strong>{target}</strong>
            {busy && (
              <p className="hint" role="status">
                Checking settings…
              </p>
            )}
            {status && (
              <p className="agent-banner" role="status">
                {errorWords(status)}
              </p>
            )}
            {error && (
              <p className="danger" role="alert">
                {errorWords(error)}
              </p>
            )}
            {review ? (
              <>
                <p className="hint">
                  {reset ? uiText("Reset this Bot to Hermes defaults?") : uiText("Import these settings for this Bot?")} Keys,
                  Bots and chats stay in place.
                </p>
                {!!review.skipped && (
                  <p className="hint">
                    Kept {review.skipped} protected or unsupported {review.skipped === 1 ? uiText("value") : 'values'}
                    .
                  </p>
                )}
                {!!review.sensitive.length && (
                  <Section title={uiText("Review access")}>
                    <Row
                      detail={
                        'Review ' +
                        review.sensitive.join(', ') +
                        '. Only use files you trust. These changes can affect commands, connections or permissions.'
                      }
                      right={
                        <Toggle
                          label={uiText("Approve access changes")}
                          on={acceptSensitive}
                          change={trust}
                          disabled={busy}
                        />
                      }
                    >
                      {uiText("Approve access changes")}
                    </Row>
                  </Section>
                )}
                {!!review.removeTools.length && (
                  <Section title={uiText("Tools to remove")}>
                    <Row
                      detail={review.removeTools.join(', ')}
                      right={
                        <Toggle
                          label={uiText("Confirm tool removal")}
                          on={confirmToolRemoval}
                          change={allowRemoval}
                          disabled={busy}
                        />
                      }
                    >
                      {uiText("Confirm tool removal")}
                    </Row>
                  </Section>
                )}
                <Section
                  title={review.changes.length + (review.changes.length === 1 ? ' change' : ' changes')}
                >
                  {review.changes.map((row, i) => (
                    <Row key={i} detail={row.before + ' → ' + row.after}>
                      {row.field}
                    </Row>
                  ))}
                </Section>
              </>
            ) : (
              <>
                <p className="hint">
                  Export removes recognized secrets. Check the file for personal text before sharing it.
                </p>
                <Section>
                  <Row icon={Download} action={() => void run({ profile, action: 'export' })}>
                    Export gateway settings
                  </Row>
                  {!readOnly && (
                    <>
                      <Row
                        label={uiText("Import gateway settings")}
                        icon={Upload}
                        detail={uiText("Choose a Hermes settings file and review changes")}
                        action={() => void run({ profile, action: 'import' })}
                      >
                        {uiText("Import gateway settings")}
                      </Row>
                      <Row
                        label={uiText("Reset gateway settings")}
                        icon={RotateCcw}
                        detail={uiText("Review defaults before applying them. Keys, Bots and chats stay in place.")}
                        action={() => void run({ profile, action: 'defaults' })}
                      >
                        {uiText("Reset gateway settings")}
                      </Row>
                    </>
                  )}
                </Section>
                {readOnly && <p className="hint">{uiText("Read-only gateway")}</p>}
              </>
            )}
          </div>
        </Dialog>
      )}
    </>
  )
}
