import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { openAgent, useHQ, workProfile } from '../store'
import { isOpenClaw } from '../shared/availability'
import { useResource, Feedback, Row, Section, Select } from './ui'
import type { FeatureProps } from './agent/AgentHub'

function useHealth(active: boolean, first?: string) {
  const bots = useHQ((s) => s.bots),
    online = useHQ((s) => s.status === 'online' && !isOpenClaw(s.host))
  const profiles = bots
    .filter((b) => !b.hidden && !b.members && b.id !== 'all')
    .map((b) => b.id)
    .sort(
      (a, b) =>
        Number(b === first) - Number(a === first) || Number(b === 'default') - Number(a === 'default'),
    )
  const [tick, change] = useState(0)
  const key = profiles.slice(0, 30).join('\n')
  const data = useResource(
    async () =>
      active && online && key
        ? window.hq.call('connectorHealth', { profiles: key.split('\n'), refresh: tick > 0 })
        : undefined,
    [active, online, key, tick],
  )
  const refresh = () => change((i) => i + 1)
  useEffect(() => {
    if (!active || !online || !data.value?.pending) return
    const retry = window.setTimeout(refresh, 11000)
    return () => clearTimeout(retry)
  }, [active, online, data.value])
  return { ...data, refresh, profiles }
}
export function ConnectorAlert({ open, close }: { open: boolean; close: () => void }) {
  const data = useHealth(open)
  const count = data.value?.issues.length
  if (!count) return null
  return (
    <div className="place-option">
      <button
        onClick={() => {
          close()
          openAgent('extensions', 'health', workProfile())
        }}
      >
        {count === 1 ? '1 connector needs attention' : count + ' connectors need attention'}
      </button>
    </div>
  )
}
const label = (status: string) =>
  status === 'sign-in'
    ? 'Sign-in required'
    : status === 'failed'
      ? 'Connection failed'
      : status === 'lazy'
        ? 'Connects when needed'
        : status[0].toUpperCase() + status.slice(1)
export function ConnectorHealth({ bot, leave, go }: FeatureProps) {
  const [focus, choose] = useState('')
  const data = useHealth(true, focus || bot.id)
  const [filter, show] = useState('all')
  const report = data.value
  function inspect(profile: string, name: string) {
    const query = 'mcp/' + name
    if (profile === bot.id) go('extensions', query)
    else leave(() => openAgent('extensions', query, profile))
  }
  const rows = (report?.rows || [])
    .filter((r) => (!focus || r.profile === focus) && (filter === 'all' || filter === r.status))
    .sort((a, b) => a.profile.localeCompare(b.profile) || a.name.localeCompare(b.name))
  return (
    <>
      <Section
        title={uiText("MCP connectors")}
        action={
          <button className="secondary" disabled={data.loading} onClick={data.refresh}>
            {uiText("Check again")}
          </button>
        }
      >
        <Row
          right={
            <Select
              label={uiText("Filter by Bot")}
              value={focus}
              options={[['', uiText("All Bots")], ...data.profiles.map((p): [string, string] => [p, '@' + p])]}
              change={choose}
            />
          }
        >
          {uiText("Bot")}
        </Row>
        <Row
          right={
            <Select
              label={uiText("Filter by status")}
              value={filter}
              options={[
                ['all', uiText("All statuses")],
                ...['sign-in', 'failed', 'disabled', 'configured', 'connecting', 'lazy', 'connected'].map(
                  (s): [string, string] => [s, label(s)],
                ),
              ]}
              change={show}
            />
          }
        >
          {uiText("Status")}
        </Row>
      </Section>
      <Feedback {...data} />
      {report && (
        <>
          <p>
            Checked {report.checked} of {data.profiles.length} Bots.{' '}
            {data.profiles.length > 30 ? 'Select a Bot to include it in the first 30. ' : ''}These checks read
            status only.
          </p>
          {report.pending && <p role="status">{uiText("Checking again shortly to confirm connection failures.")}</p>}
          {report.unavailable.length > 0 && (
            <p role="status">
              Couldn’t check {report.unavailable.map((p) => '@' + p).join(', ')}. Previous alerts expire after
              24 hours.
            </p>
          )}
          {report.issues.length > 0 && (
            <Section title={uiText("Needs attention")}>
              {report.issues
                .filter((r) => !focus || focus === r.profile)
                .map((r) => (
                  <Row
                    key={r.profile + ':' + r.name}
                    action={() => inspect(r.profile, r.name)}
                    detail={
                      (r.status === 'sign-in'
                        ? 'Open Server account to sign in.'
                        : 'Test the connection and review its tools.') +
                      ' Last confirmed ' +
                      new Date(r.confirmed).toLocaleString()
                    }
                  >
                    {r.name} · @{r.profile}
                  </Row>
                ))}
            </Section>
          )}
          <Section title={uiText("Details")}>
            {rows.map((r) => (
              <Row
                key={r.profile + ':' + r.name}
                action={() => inspect(r.profile, r.name)}
                detail={[label(r.status), r.transport, r.source, r.tools + ' tools'].join(' · ')}
              >
                {r.name} · @{r.profile}
              </Row>
            ))}
            {!rows.length && (
              <Row>{report.checked ? 'No matching connectors.' : 'No current status is available.'}</Row>
            )}
          </Section>
        </>
      )}
    </>
  )
}
