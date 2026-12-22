import { uiText } from '../shared/localization'
import { useMemo, useState } from 'react'
import type { Listing } from '../../electron/marketplace'
import { pluginSource } from '../shared/checkins'
import { brainPlugin } from '../shared/gbrain'
import { useHQ } from '../store'
import { AgentSearch } from './agent/Config'
import { InstallPlugin } from './agent/InstallPlugin'
import { CatalogEntry } from './CatalogEntry'
import { Feedback, Row, Section, Select, useResource } from './ui'
const choices = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))
const tier = (r: Listing) =>
  [r.kind, r.tier, r.category, r.author, r.stars !== undefined && r.stars + ' stars']
    .filter(Boolean)
    .join(' · ')

const hqEntries = [
  { name: 'Proactivity', identifier: pluginSource, category: 'Automation',
    description: 'Check-ins can read recent chats and connected apps and suggest work. Enable them in Check-ins after installation.' },
  { name: 'GBrain', identifier: 'mrcharlesiv/hermes-hq-plugins/' + brainPlugin, category: 'Memory',
    description: 'Read GBrain on the Hermes computer. Results may reach the Bot’s model. Writes and automatic recall start off.' },
]
type HQEntry = typeof hqEntries[number]

export function MarketCatalog({ profile, inspect }: { profile: string; inspect: (id: string) => void }) {
  const [tick, reload] = useState(0)
  const market = useResource(() => window.hq.call('marketplace', { refresh: tick > 0 }), [tick], true)
  const [query, type] = useState('')
  const [kind, filter] = useState('')
  const [facets, refine] = useState({ trust: [] as string[], category: [] as string[], tag: [] as string[] })
  const { trust, category, tag } = facets
  function toggle(key: keyof typeof facets, value: string) {
    if (!value) return
    const list = facets[key]
    refine({ ...facets, [key]: list.includes(value) ? list.filter(v => v !== value) : [...list, value] })
    go(1)
  }
  const [hq, viewHQ] = useState<HQEntry>()
  const [sort, order] = useState('Featured')
  const [page, go] = useState(1)
  const [detail, open] = useState<Listing>()
  const [installed, done] = useState(false)
  const readonly = useHQ((s) => s.host?.readOnly)
  const { categories, tags } = useMemo(() => {
    const data = (market.value?.rows || []).filter((r) => !kind || r.kind === kind)
    return { categories: choices([...data.map((r) => r.category), ...(kind === 'Skill' ? [] : hqEntries.map(r => r.category))]), tags: choices(data.flatMap((r) => r.tags)) }
  }, [market.value, kind])
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/)
    const result = (market.value?.rows || []).filter((r) => {
      if (
        (kind && kind !== r.kind) ||
        (trust.length && !trust.includes(r.tier)) ||
        (category.length && !category.includes(r.category)) ||
        (tag.length && !tag.some(t => r.tags.includes(t)))
      )
        return false
      const label = [r.name, r.author, r.category, r.source, r.identifier, r.description, ...r.tags]
        .join(' ')
        .toLowerCase()
      return terms.every((t) => label.includes(t))
    })
    return result.sort((a, b) => {
      const prefix = (r: Listing) => Number(!!terms[0] && r.name.toLowerCase().startsWith(terms[0]))
      return (
        prefix(b) - prefix(a) ||
        (sort === 'Featured'
          ? (a.featured || Infinity) - (b.featured || Infinity)
          : sort === 'Stars'
            ? (b.stars ?? -1) - (a.stars ?? -1)
            : sort === 'Newest'
              ? b.added - a.added
              : sort === 'Updated'
                ? b.updated - a.updated
                : 0) ||
        a.name.localeCompare(b.name)
      )
    })
  }, [query, market.value, kind, trust, category, tag, sort])
  const current = Math.min(page, Math.max(1, Math.ceil(matches.length / 20)))
  const choose = (set: (v: string) => void) => (v: string) => {
    set(v)
    go(1)
  }
  const ours = kind === 'Skill' || trust.length || tag.length ? [] : hqEntries.filter(item =>
    (!category.length || category.includes(item.category)) && query.trim().toLowerCase().split(/\s+/)
      .every(word => ['HQ', item.name, item.identifier, item.category, item.description].join(' ').toLowerCase().includes(word)))
  const browsing = !query.trim() && !kind && !trust.length && !category.length && !tag.length && sort === 'Featured' && current === 1
  if (hq) return <Section title={hq.name + ' · HQ beta'}>
    <Row action={() => { viewHQ(undefined); done(false) }}>{uiText("Back to catalog")}</Row>
    <p className="gateway-text">{hq.description}</p>
    <Row detail={hq.identifier}>{uiText("HQ source · Outside the Nous review program")}</Row>
    {installed ? <p role="status">Installed for @{profile}. Check whether Hermes needs a restart.</p> :
      !readonly && <InstallPlugin profile={profile} source={hq.identifier} done={() => done(true)} />}
  </Section>
  if (detail)
    return (
      <Section title={detail.name}>
        <Row
          action={() => {
            open(undefined)
            done(false)
          }}
        >
          {uiText("Back to catalog")}
        </Row>
        <Row detail={tier(detail)}>{detail.identifier}</Row>
        <p className="gateway-text">{detail.description}</p>
        <Row detail={detail.source}>{uiText("Source")}</Row>
        {!!detail.requirements.length && <Row detail={detail.requirements.join(', ')}>{uiText("Requires")}</Row>}
        {!!detail.tags.length && (
          <Row detail={detail.tags.join(', ')}>{detail.kind === 'Plugin' ? uiText("Tools") : uiText("Tags")}</Row>
        )}
        {!!detail.updated && <Row detail={new Date(detail.updated).toLocaleDateString()}>{uiText("Updated")}</Row>}
        {detail.kind === 'Skill' ? (
          <Row action={() => inspect(detail.identifier)}>Review skill for @{profile}</Row>
        ) : installed ? (
          <p role="status">
            Plugin installed for @{profile}. Check Apps & extensions for settings and any required restart.
          </p>
        ) : readonly ? (
          <p>{uiText("Installation requires write access.")}</p>
        ) : (
          <InstallPlugin profile={profile} source={detail.identifier} catalogEntry done={() => done(true)} />
        )}
      </Section>
    )
  return (
    <>
      <AgentSearch label={uiText("Search skills, plugins and authors")} value={query} change={choose(type)} />
      <div className="agent-actions left">
        <Select
          label={uiText("Listing type")}
          value={kind}
          options={[
            ['', uiText("All types")],
            ['Plugin', uiText("Plugins")],
            ['Skill', uiText("Skills")],
          ]}
          change={(v) => {
            choose(filter)(v)
            refine({ trust, category: [], tag: [] })
          }}
        />
        <Select
          label={uiText("Catalog trust")}
          value=""
          options={[['', uiText("All sources")], 'Official', 'Certified', 'Community']}
          change={v => toggle('trust', v)}
        />
        <Select
          label={uiText("Sort catalog")}
          value={sort}
          options={['Featured', 'Stars', 'Newest', 'Updated', 'Name']}
          change={choose(order)}
        />
        <Select
          label={uiText("Catalog category")}
          value=""
          options={[['', uiText("All categories")], ...categories]}
          change={v => toggle('category', v)}
        />
        {!!tags.length && (
          <Select
            label={uiText("Catalog tag")}
            value=""
            options={[['', uiText("Tags and tools")], ...tags]}
            change={v => toggle('tag', v)}
          />
        )}
      </div>
      <div className="agent-actions left">
        {(['trust','category','tag'] as const).flatMap(key => facets[key].map(value =>
          <button key={key + value} className="secondary" aria-label={'Remove ' + key + ' filter ' + value}
            onClick={() => toggle(key, value)}>{value} ×</button>))}
        {!!(trust.length || category.length || tag.length) &&
          <button className="link" onClick={() => { refine({ trust: [], category: [], tag: [] }); go(1) }}>{uiText("Clear filters")}</button>}
      </div>
      <Feedback {...market} />
      {browsing && <>
        <p className="agent-banner">Review the source and permissions before installing for @{profile}.</p>
        {(['Plugin','Skill'] as const).map(type => {
          const picks = matches.filter(row => row.kind === type && (type === 'Skill' ? row.stars : row.featured))
          if (type === 'Skill') picks.sort((a,b) => (b.stars || 0) - (a.stars || 0))
          return picks.length > 0 && <Section key={type} title={type === 'Skill' ? 'Popular skills' : 'Featured plugins'}>
            {picks.slice(0, 3).map(row => <Row key={row.identifier} detail={tier(row)} action={() => open(row)}>{row.name}</Row>)}
          </Section>
        })}
      </>}
      {ours.length > 0 && <Section title={uiText("From HQ")}>
        {ours.map(item => <Row key={item.identifier} detail={item.category + ' · Beta'} action={() => viewHQ(item)}>{item.name}</Row>)}
        <p className="gateway-text">{uiText("HQ publishes these plugins separately. Nous has not reviewed them.")}</p>
      </Section>}
      {market.value?.unavailable.map((w) => (
        <p key={w} role="alert">
          {w}
        </p>
      ))}
      <Section
        title={matches.length + ' results'}
        action={
          <button className="secondary" disabled={market.loading} onClick={() => reload((n) => n + 1)}>
            {uiText("Refresh catalog")}
          </button>
        }
      >
        {matches.slice((current - 1) * 20, current * 20).map((r) => (
          <CatalogEntry
            key={r.kind + r.identifier}
            slug={r.identifier}
            name={r.name + (r.featured ? ' · Featured' : '')}
            skill={r.kind === 'Skill'}
            action={() => open(r)}
            detail={[tier(r), r.description.slice(0, 130)].filter(Boolean).join(' · ')}
          />
        ))}
        {!matches.length && !ours.length && !market.loading && <Row>{uiText("No matching skills or plugins.")}</Row>}
        {current > 1 && <Row action={() => go(current - 1)}>{uiText("Previous page")}</Row>}
        {current * 20 < matches.length && <Row action={() => go(current + 1)}>{uiText("Next page")}</Row>}
      </Section>
    </>
  )
}
