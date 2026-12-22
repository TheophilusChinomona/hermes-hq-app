import { uiText } from '../shared/localization'
import { useState } from 'react'
import type { CloudEdit, CloudState } from '../../electron/cloudBrowser'
import { useHQ } from '../store'
import { errorText } from '../shared/identity'
import { Feedback, Row, Section, useResource } from './ui'
export function BrowserCloud({ changed }: { changed: () => void }) {
  const readonly = useHQ((s) => s.host?.readOnly)
  const state = useResource(() => window.hq.call('browserCloud', {}), [])
  const [updated, save] = useState<CloudState>()
  const [key, type] = useState('')
  const [review, ask] = useState<CloudEdit>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const before = updated || state.value
  async function apply() {
    if (!review || readonly || busy) return
    wait(true)
    fail('')
    try {
      const result = await window.hq.call('browserCloud', { edit: review })
      type('')
      save(result)
      changed()
    } catch (e) {
      fail(errorText(e))
      save(undefined)
      state.reload()
    } finally {
      wait(false)
      ask(undefined)
    }
  }
  return (
    <Section title="Browser Use Cloud">
      <Feedback {...state} />
      {before && (
        <>
          <Row detail={before.all ? uiText("All current and future Bots") : 'Each Bot chooses separately'}>
            {before.keySet ? 'Key saved on gateway' : 'No key saved'}
          </Row>
          {!!before.skipped.length && <p role="status">Could not switch {before.skipped.join(', ')}.</p>}
          {!readonly &&
            (review ? (
              <div className="watch-confirm">
                <strong>
                  {review.kind === 'key'
                    ? 'Save this key on the gateway?'
                    : review.kind === 'forget'
                      ? 'Forget the cloud key?'
                      : review.enabled
                        ? 'Use cloud browsers for all Bots?'
                        : 'Restore individual browsers?'}
                </strong>
                <p>
                  {review.kind === 'key'
                    ? 'Hermes will verify this key with Browser Use.'
                    : review.kind === 'forget'
                      ? 'Bots that rely on this key can lose browser access.'
                      : 'This can restart active browsers. Cloud browsing sends browser data to Browser Use and can incur charges.'}
                </p>
                <button className="secondary" disabled={busy} onClick={() => ask(undefined)}>
                  {uiText("Cancel")}
                </button>
                <button className="primary" disabled={busy} onClick={() => void apply()}>
                  Confirm cloud change
                </button>
              </div>
            ) : (
              <>
                <label>
                  Browser Use API key
                  <input
                    type="password"
                    className="field"
                    autoComplete="new-password"
                    value={key}
                    onChange={(e) => type(e.target.value)}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={!key.trim()}
                  onClick={() => ask({ before, kind: 'key', key })}
                >
                  Review key
                </button>
                {before.keySet && !before.all && (
                  <Row action={() => ask({ before, kind: 'forget' })}>{uiText("Forget cloud key…")}</Row>
                )}
                {before.canApplyAll && (before.keySet || before.all) && (
                  <Row action={() => ask({ before, kind: 'all', enabled: !before.all })}>
                    {before.all ? 'Restore individual browsers…' : 'Use for all Bots…'}
                  </Row>
                )}
              </>
            ))}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </Section>
  )
}
