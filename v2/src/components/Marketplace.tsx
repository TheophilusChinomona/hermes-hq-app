import { uiText } from '../shared/localization'
import '../agent.css'
import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { modal, openAgent, useHQ } from '../store'
import { errorText } from '../shared/identity'
import { MarketCatalog } from './MarketCatalog'
import { Feedback, Row, Section, Select, useResource } from './ui'
import { InstallPlugin } from './agent/InstallPlugin'
import { AgentSearch } from './agent/Config'

export function Marketplace({ profile }: { profile: string }) {
  const bots = useHQ((s) => s.bots).filter((b) => !b.hidden && !b.members && b.id !== 'all')
  const [target, pick] = useState(profile)
  const chosen = bots.some((b) => b.id === target) ? target : profile
  return (
    <>
      {bots.length > 1 && (
        <Row
          right={
            <Select
              label={uiText("Install to Bot")}
              options={bots.map((b) => [b.id, '@' + b.id])}
              value={chosen}
              change={pick}
            />
          }
        >
          {uiText("Install to")}
        </Row>
      )}
      <Store key={chosen} profile={chosen} />
    </>
  )
}
function Store({ profile }: { profile: string }) {
  const readonly = useHQ((s) => s.host?.readOnly)
  const [category, pick] = useState<'skills' | 'plugins' | 'all'>('all')
  const [query, type] = useState('')
  const [search, find] = useState('')
  const [page, go] = useState(1)
  const [selected, inspect] = useState('')
  const [busy, save] = useState(false)
  const [installed, finish] = useState('')
  const [failure, fail] = useState('')
  const catalog = useResource(
    async () =>
      category !== 'skills'
        ? undefined
        : window.hq.rpc(
            profile,
            'skills.manage',
            search ? { action: 'search', query: search } : { action: 'browse', page, page_size: 20 },
          ),
    [profile, category, search, page],
  )
  const review = useResource(async () => {
    if (!selected) return
    const result = await window.hq.rpc(profile, 'skills.manage', { action: 'inspect', query: selected })
    if (!result.info?.name || !result.info.identifier)
      throw Error('The gateway could not identify a unique skill. Choose a catalog entry.')
    return { selected, info: result.info }
  }, [profile, selected])
  const skill = review.value?.selected === selected ? review.value.info : undefined
  async function install() {
    if (!skill?.identifier || busy || readonly || installed) return
    save(true)
    fail('')
    try {
      const result = await window.hq.rpc(profile, 'skills.manage', {
        action: 'install',
        query: skill.identifier,
      })
      if (!result.installed)
        throw Error('The gateway could not confirm the installation. Check installed skills.')
      finish(skill.name!)
    } catch (e) {
      fail(errorText(e))
    } finally {
      save(false)
    }
  }
  const reviewing = selected && (
    <>
      <button
        className="secondary"
        disabled={busy}
        onClick={() => {
          inspect('')
          fail('')
          finish('')
        }}
      >
        <ArrowLeft size={14} />
        {uiText("Back to Marketplace")}
      </button>
      <Feedback {...review} />
      {skill && (
        <Section title={skill.name}>
          <Row detail={skill.description}>{skill.identifier}</Row>
          {skill.skill_md_preview && <p className="gateway-text">{skill.skill_md_preview}</p>}
          <p>
            Installing makes these instructions available to @{profile}. Review the source and install only
            skills you trust.
          </p>
          {failure && <p role="alert">{failure}</p>}
          {installed ? (
            <Row action={() => modal('skills', profile)}>{uiText("View installed skills")}</Row>
          ) : (
            <button className="primary" disabled={busy || readonly} onClick={() => void install()}>
              {busy ? uiText("Installing…") : 'Install for @' + profile}
            </button>
          )}
        </Section>
      )}
    </>
  )
  const entries = search
    ? catalog.value?.results?.map((r) => ({ ...r, identifier: r.name, trust: '', source: '' }))
    : catalog.value?.items
  return (
    <>
      {reviewing}
      <div hidden={!!reviewing}>
        <div className="agent-pills" role="group" aria-label={uiText("Marketplace views")}>
          <button aria-pressed={category === 'all'} onClick={() => pick('all')}>
            Nous Research catalog
          </button>
          <button aria-pressed={category === 'skills'} onClick={() => pick('skills')}>
            Gateway skills
          </button>
          <button aria-pressed={category === 'plugins'} onClick={() => pick('plugins')}>
            {uiText("Install by name or URL")}
          </button>
        </div>
        {category === 'all' ? (
          <MarketCatalog profile={profile} inspect={inspect} />
        ) : category === 'plugins' ? (
          <InstallPlugin profile={profile} done={() => {}} />
        ) : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                go(1)
                find(query.trim())
              }}
            >
              <AgentSearch label={uiText("Search skill catalog")} value={query} change={type} />
              <button className="secondary" type="submit">
                {uiText("Search catalog")}
              </button>
            </form>
            <Feedback {...catalog} />
            {!catalog.loading && catalog.value && (
              <Section title={search || uiText("Skill catalog")}>
                {!entries?.length && <Row>{uiText("No matching skills.")}</Row>}
                {entries?.map((r, i) => (
                  <Row
                    key={i}
                    action={r.identifier || r.name ? () => inspect(r.identifier || r.name!) : undefined}
                    detail={[r.source, r.trust, r.description].filter(Boolean).join(' · ')}
                  >
                    {r.name || r.identifier}
                  </Row>
                ))}
                {!search && page > 1 && <Row action={() => go(page - 1)}>{uiText("Previous page")}</Row>}
                {!search && page < (catalog.value.total_pages || 1) && (
                  <Row action={() => go(page + 1)}>{uiText("Next page")}</Row>
                )}
              </Section>
            )}
          </>
        )}
        <Section title={uiText("Manage")}>
          <Row action={() => modal('skills', profile)}>{uiText("Installed skills")}</Row>
          <Row action={() => openAgent('extensions', 'mcp', profile)}>{uiText("MCP servers")}</Row>
          <Row action={() => modal('apps', profile)}>{uiText("Connected apps")}</Row>
        </Section>
      </div>
    </>
  )
}
