import { uiText } from '../../shared/localization'
import { useState } from 'react'
import { fieldLabel } from '../../shared/agent'
import { fieldMatches } from '../../shared/settingsIndex'
import { Feedback, Row, Section, useResource } from '../ui'
import { AgentSearch } from './Config'

// The remote gateway supplies descriptions. The installed-config editor belongs to Local Hermes.
export function GatewayFields({ profile, initial }: { profile: string; initial: string }) {
  const [query, change] = useState(initial)
  const schema = useResource(() => window.hq.call('settingsIndex', { profile }), [profile])
  const matches = fieldMatches(schema.value ?? [], query)
  return <>
    <AgentSearch label={uiText("Search gateway settings")} value={query} change={change} />
    <p className="agent-copy">These are field descriptions for @{profile}. Use the gateway to change its settings.</p>
    <Feedback {...schema} />
    {schema.value && <Section title={uiText("Gateway settings")}>
      {matches.map(({ key, description }) => (
        <Row key={key} detail={<><code>{key}</code> {description}</>}>
          <span tabIndex={-1} data-setting-focus={key}>{fieldLabel(key)}</span>
        </Row>
      ))}
      {!matches.length && <Row>{uiText("No matching fields reported by this gateway.")}</Row>}
    </Section>}
  </>
}
