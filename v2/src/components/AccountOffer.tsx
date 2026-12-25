import { useEffect, useRef } from 'react'
import { ChevronRight, Copy } from 'lucide-react'
import { canOpenAgent, canOpenWork } from '../shared/availability'
import { uiText } from '../shared/localization'
import { accountOffer, accountWays, poolKey } from '../shared/providerAccounts'
import type { ProviderLimits } from '../shared/usageLimits'
import { openAgent, useHQ } from '../store'
import { openTerminalWith } from '../terminalHandoff'
import { Button, copy, Row, Section } from './ui'

let wanted: { provider: string; at: number } | undefined
/** The provider a plan just sent someone to its accounts for. Any later visit opens the page as it is. */
export const wantedProvider = () => (wanted && Date.now() - wanted.at < 3000 ? wanted.provider : undefined)

export function AccountOffer({
  groups,
  index,
  profile,
}: {
  groups: ProviderLimits[]
  index: number
  profile: string
}) {
  const can = useHQ(
    (s) =>
      s.host?.engine !== 'openclaw' &&
      !s.host?.readOnly &&
      canOpenAgent(s.host, 'model', 'provider-accounts'),
  )
  const offer = can ? accountOffer(groups, index) : undefined
  if (!offer) return null
  const { name, slug } = groups[index]
  return (
    <button
      type="button"
      className="link account-offer"
      onClick={() => {
        wanted = { provider: poolKey(slug), at: Date.now() }
        openAgent('model', 'provider-accounts', profile)
      }}
    >
      {uiText(offer === 'manage' ? 'Manage %@ accounts…' : 'Add backup %@ account…').replace(
        '%@',
        () => name,
      )}
      <ChevronRight size={14} aria-hidden="true" />
    </button>
  )
}

/** How to add a second account beside the first, for the provider a used-up plan named. */
export function AnotherAccount({
  provider,
  profile,
  addKey,
}: {
  provider: string
  profile: string
  addKey: () => void
}) {
  const terminal = useHQ((s) => canOpenWork(s.host, 'terminal'))
  const ways = accountWays(provider)
  const command = 'hermes auth add ' + provider + ' --type oauth'
  const section = useRef<HTMLDivElement>(null)
  useEffect(() => section.current?.scrollIntoView({ block: 'nearest' }), [])
  return (
    <div ref={section}>
      <Section title={uiText('Add another %@ account').replace('%@', () => provider)}>
        {ways.signIn && (
          <Row
            detail={command}
            right={
              <>
                <Button
                  plain
                  icon={Copy}
                  size={15}
                  label={uiText('Copy command')}
                  onClick={() => void copy(command)}
                />
                {terminal && (
                  <button className="secondary" onClick={() => openTerminalWith(command)}>
                    {uiText('Open in Terminal')}
                  </button>
                )}
              </>
            }
          >
            {uiText('Sign in to a second account from @%@’s terminal. The first one stays.').replace(
              '%@',
              () => profile,
            )}
          </Row>
        )}
        {ways.key && <Row action={addKey}>{uiText('Add an API key')}</Row>}
      </Section>
    </div>
  )
}
