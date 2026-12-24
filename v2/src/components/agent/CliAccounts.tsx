import { useEffect, useState } from 'react'
import { uiText } from '../../shared/localization'
import type { Ops } from '../../shared/types'
import { Feedback, Row, useResource } from '../ui'
import { useAction } from './Workspace'

type Account = NonNullable<Ops['providerSignIn'][1]['accounts']>[number]
const states: Record<Account['state'], string> = {
  active: 'Active now',
  ready: 'Ready',
  rate_limited: 'At its limit',
  signed_out: 'Signed out',
}

/** The sign-ins one provider's own app holds for this Bot. Hermes moves to the next when one runs out. */
export function CliAccounts({ profile, provider, disabled, signIn, listed, left, changed }: {
  profile: string
  provider: string
  disabled: boolean
  signIn: (account: string) => void
  /** Accounts shown here, so the account list below does not repeat them. */
  listed: (provider: string, ids: string[]) => void
  left: (provider: string, id: string) => number | undefined
  changed: () => void
}) {
  const data = useResource(() => window.hq.call('providerSignIn', { profile, provider, action: 'accounts' }), [profile, provider])
  const action = useAction()
  const [removing, ask] = useState<string>()
  const accounts = data.value?.accounts
  useEffect(() => { if (accounts) listed(provider, accounts.map((a) => a.id)) }, [accounts, provider, listed])
  useEffect(() => () => listed(provider, []), [provider, listed])
  return (
    <>
      <Feedback {...data} />
      {accounts?.map((account) => {
        const allowance = left(provider, account.id)
        const detail = [
          uiText(states[account.state]),
          account.resetsAt && uiText('Resets %@').replace('%@', () => new Date(account.resetsAt!).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
          allowance != null && uiText('%@ left').replace('%@', Math.floor(allowance) + '%'),
        ].filter(Boolean).join(' · ')
        return (
          <Row
            key={account.id}
            detail={removing === account.id ? uiText('Remove this account from Hermes? You can add it again later.') : detail}
            right={disabled ? undefined : removing === account.id ? (
              <>
                <button
                  className="secondary danger"
                  disabled={action.busy}
                  onClick={() => void action.run(async () => {
                    const result = await window.hq.call('providerSignIn', { profile, provider, action: 'remove_account', account: account.id })
                    ask(undefined)
                    data.reload()
                    changed()
                    return result.message
                  })}
                >
                  {uiText('Confirm removal')}
                </button>
                <button className="secondary" disabled={action.busy} onClick={() => ask(undefined)}>{uiText('Cancel')}</button>
              </>
            ) : (
              <>
                {account.canSignIn && (
                  <button className="secondary" aria-label={uiText('Sign in again') + ': ' + account.label} onClick={() => signIn(account.id)}>
                    {uiText('Sign in again')}
                  </button>
                )}
                <button className="secondary" aria-label={uiText('Remove') + ': ' + account.label} onClick={() => ask(account.id)}>
                  {uiText('Remove')}
                </button>
              </>
            )}
          >
            {account.label}
          </Row>
        )
      })}
      {accounts && !disabled && (
        <button className="secondary" onClick={() => signIn('new')}>{uiText('Add account')}</button>
      )}
      {action.feedback}
    </>
  )
}
