import { useEffect, useState } from 'react'
import { uiText } from '../../shared/localization'
import { usageSource } from '../../gatewayUsage'
import { useHQ } from '../../store'
import { Feedback, Row, Section, useResource } from '../ui'
import { ProviderDetails } from '../UsageMeter'

const waits = [1000, 2000, 4000, 6000]

/** What each provider still allows, on Gateway status. Read when the page opens, on Refresh and on Check. */
export function ClawProviderWindows({ profile, reads }: { profile: string; reads: number }) {
  const offered = useHQ((s) => usageSource(s.host) === 'status')
  const [round, again] = useState({ reads, retry: 0 })
  const retry = round.reads === reads ? round.retry : 0
  const usage = useResource(
    async () => (offered ? window.hq.call('clawUsage', { profile }) : undefined),
    [profile, offered, reads, retry],
    true,
  )
  const { value, error, loading } = usage
  // A cold read answers that the gateway is still asking the providers.
  const pending = !!value?.refreshing && !error
  useEffect(() => {
    if (!pending || loading || retry >= waits.length) return
    const timer = setTimeout(() => again({ reads, retry: retry + 1 }), waits[retry])
    return () => clearTimeout(timer)
  }, [pending, loading, retry, reads])
  const groups = value?.groups ?? [],
    silent = value?.silent ?? []
  if (!offered || (!error && !pending && !groups.length && !silent.length)) return null
  return (
    <Section title={uiText('Provider usage windows')}>
      {error && <Feedback loading={false} error={error} reload={usage.reload} />}
      {pending &&
        (retry < waits.length ? (
          <Row>{uiText('Refreshing provider quota windows…')}</Row>
        ) : (
          !groups.length && <Row>{uiText('Provider usage is still refreshing. Try again shortly.')}</Row>
        ))}
      {!error &&
        groups.map((group, i) => (
          <ProviderDetails key={group.slug + i} group={group} mode="single" now={Date.now()} />
        ))}
      {!error &&
        silent.map((provider, i) => (
          <Row
            key={i}
            detail={uiText(
              provider.failed ? 'The provider could not update these limits.' : 'No usage windows reported.',
            )}
          >
            {provider.name}
          </Row>
        ))}
    </Section>
  )
}
