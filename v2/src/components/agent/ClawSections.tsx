import { isClawTool } from '../../shared/clawTools'
import { ClawUsageReport } from './ClawUsageReport'
import { ClawPanelView } from './ClawPanelView'
import type { FeatureProps } from './AgentHub'
import { useState } from 'react'
import { useHQ } from '../../store'
import { canOpenAgent } from '../../shared/availability'
import {
  sessionWorkspaceKey,
  clawSections,
  relatedClawTools,
  clawCategories,
  type ClawSection,
} from '../../shared/clawSections'
import { Feedback, Row, Section, Select, useResource } from '../ui'
export function ClawSections({
  profile,
  initial,
  protect,
}: {
  profile: string
  initial?: string
  protect: FeatureProps['protect']
}) {
  const [targetKey, target] = useState(() => sessionWorkspaceKey(initial))
  const host = useHQ((s) => s.host)
  const available = (key: string) => canOpenAgent(host, 'system', key)
  const [editing, lock] = useState(false)
  const [section, pick] = useState<ClawSection>(
    targetKey
      ? 'sessionWorkspace'
      : initial && Object.hasOwn(clawSections, initial)
        ? (initial as ClawSection)
        : 'status',
  )
  const [text, type] = useState('')
  const [query, search] = useState<string>()
  const memory = section === 'memory'
  const response = useResource(
    async () =>
      isClawTool(section) || (memory && !query)
        ? undefined
        : window.hq.call('clawRead', { profile, section, query }),
    [profile, section, query],
  )
  const filter = memory ? '' : text.toLowerCase().trim()
  const rows = response.value?.filter(
    (r) => !filter || (r.name + ' ' + r.detail).toLowerCase().includes(filter),
  )
  const choose = (s: ClawSection) => {
    type('')
    search(undefined)
    target(undefined)
    pick(s)
  }
  const selector = (
    <Row
      right={
        <Select
          label="OpenClaw section"
          value={section}
          options={Object.entries(clawSections).filter(([key]) => available(key))}
          group={(id) => clawCategories[id as ClawSection]}
          disabled={editing}
          change={(v) => choose(v as ClawSection)}
        />
      }
    >
      View
    </Row>
  )
  if (isClawTool(section))
    return (
      <>
        <Section title={'OpenClaw · @' + profile}>
          {selector}
          {section === 'status' && relatedClawTools.status?.filter(available).map(key =>
            <Row key={key} action={() => choose(key)}>{clawSections[key]}</Row>)}
        </Section>
        {section === 'usageReport' ? <ClawUsageReport profile={profile}/> : <ClawPanelView
          key={profile + ':' + section}
          profile={profile}
          section={section}
          sessionKey={targetKey}
          lock={lock}
          protect={protect}
        />}
      </>
    )
  return (
    <>
      <Section
        title={'OpenClaw · @' + profile}
        action={
          <button className="secondary" onClick={response.reload} disabled={response.loading}>
            Refresh
          </button>
        }
      >
        {selector}
        {relatedClawTools[section]?.filter(available).map((key) => (
          <Row key={key} action={() => choose(key)}>
            {clawSections[key]}
          </Row>
        ))}
        {section === 'files' && query ? (
          <Row
            action={() => {
              search(undefined)
              type('')
            }}
          >
            Back to agent files
          </Row>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (memory && text.trim()) search(text.trim())
            }}
          >
            <Row
              right={
                <input
                  className="field"
                  type="search"
                  aria-label={memory ? 'Search memory' : 'Filter results'}
                  value={text}
                  maxLength={500}
                  onChange={(e) => type(e.target.value)}
                />
              }
            >
              {memory ? 'Search memory' : 'Filter results'}
            </Row>
            {memory && (
              <button className="secondary" disabled={!text.trim() || response.loading}>
                Search memory
              </button>
            )}
          </form>
        )}
      </Section>
      <Section title={clawSections[section]}>
        <Feedback {...response} />
        {rows?.length === 0 && <Row>No matching records</Row>}
        {rows?.map((r, i) =>
          section === 'dreams' || (section === 'files' && query) ? (
            <pre key={i} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              {r.detail}
            </pre>
          ) : (
            <Row
              key={i}
              detail={r.detail}
              action={
                r.file
                  ? () => {
                      type('')
                      search(r.file)
                    }
                  : undefined
              }
            >
              {r.name || 'Record'}
            </Row>
          ),
        )}
      </Section>
    </>
  )
}
