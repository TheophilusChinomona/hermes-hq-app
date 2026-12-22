import { uiText } from '../shared/localization'
import { useState } from 'react'
import { browserIssues, routingSummary, type BrowserAccess, type BrowserFix } from '../shared/browserPolicy'
import { useHQ } from '../store'
import { useResource, Section, Row } from './ui'
import { useAction } from './agent/Workspace'
export function BrowserWarnings({
  policy,
  apply,
}: {
  policy: BrowserAccess
  apply: (change: BrowserFix) => undefined | (() => void)
}) {
  return (
    <Section title={uiText("Browser profile and network")}>
      {policy.real && (
        <p className="settings-note">
          Hermes can use a copy of the gateway computer’s default Chromium profile, including its saved
          website sign-ins.
        </p>
      )}
      {browserIssues(policy).map((issue) => {
        const action = issue.fix && apply(issue.fix)
        return (
          <Row key={issue.message} detail={issue.message} action={action}>
            {action ? issue.label : 'Check browser settings'}
          </Row>
        )
      })}
      <p className="settings-note">{routingSummary(policy)}</p>
    </Section>
  )
}

export function BrowserPolicy({
  profile,
  refresh,
  disabled,
}: {
  profile: string
  refresh: () => void
  disabled: boolean
}) {
  const data = useResource(() => window.hq.call('browserPolicy', { profile }), [profile])
  const [change, review] = useState<BrowserFix>()
  const action = useAction()
  const readOnly = useHQ((s) => s.host?.readOnly)
  const result = data.value
  if (!result) return null
  const issue = change && browserIssues(result.policy).find((i) => i.fix === change)
  return (
    <>
      {issue && change ? (
        <Section title={issue.label}>
          <div className="watch-confirm">
            <p>{issue.message}</p>
            <p>
              Apply to @{profile} on the gateway? This can change which sign-ins and local sites the Bot can
              use.
            </p>
            <div>
              <button className="secondary" disabled={action.busy} onClick={() => review(undefined)}>
                {uiText("Cancel")}
              </button>
              <button
                className="pill"
                disabled={action.busy || disabled || readOnly}
                onClick={() =>
                  void action.run(async () => {
                    data.reloadWith(
                      await window.hq.call('browserPolicy', {
                        profile,
                        edit: { fix: change, revision: result.revision },
                      }),
                    )
                    review(undefined)
                    refresh()
                  }, 'Browser settings verified.')
                }
              >
                Apply change
              </button>
            </div>
          </div>
        </Section>
      ) : (
        <BrowserWarnings
          policy={result.policy}
          apply={(fix) => (readOnly || disabled || action.busy ? undefined : () => review(fix))}
        />
      )}
      {action.feedback}
    </>
  )
}
