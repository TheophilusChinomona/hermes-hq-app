import { useMemo, useState } from 'react'
import type { Listing } from '../../electron/marketplace'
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

export function MarketCatalog({ profile, inspect }: { profile: string; inspect: (id: string) => void }) {
  const [tick, reload] = useState(0)
  const market = useResource(() => window.hq.call('marketplace', { refresh: tick > 0 }), [tick], true)
  const [query, type] = useState('')
  const [kind, filter] = useState('')
  const [trust, limit] = useState('')
  const [category, pick] = useState('')
  const [tag, select] = useState('')
  const [sort, order] = useState('Featured')
  const [page, go] = useState(1)
  const [detail, open] = useState<Listing>()
  const [installed, done] = useState(false)
  const readonly = useHQ((s) => s.host?.readOnly)
  const { categories, tags } = useMemo(() => {
    const data = (market.value?.rows || []).filter((r) => !kind || r.kind === kind)
    return { categories: choices(data.map((r) => r.category)), tags: choices(data.flatMap((r) => r.tags)) }
  }, [market.value, kind])
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/)
    const result = (market.value?.rows || []).filter((r) => {
      if (
        (kind && kind !== r.kind) ||
        (trust && trust !== r.tier) ||
        (category && category !== r.category) ||
        (tag && !r.tags.includes(tag))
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
  if (detail)
    return (
      <Section title={detail.name}>
        <Row
          action={() => {
            open(undefined)
            done(false)
          }}
        >
          Back to catalog
        </Row>
        <Row detail={tier(detail)}>{detail.identifier}</Row>
        <p className="gateway-text">{detail.description}</p>
        <Row detail={detail.source}>Source</Row>
        {!!detail.requirements.length && <Row detail={detail.requirements.join(', ')}>Requires</Row>}
        {!!detail.tags.length && (
          <Row detail={detail.tags.join(', ')}>{detail.kind === 'Plugin' ? 'Tools' : 'Tags'}</Row>
        )}
        {!!detail.updated && <Row detail={new Date(detail.updated).toLocaleDateString()}>Updated</Row>}
        {detail.kind === 'Skill' ? (
          <Row action={() => inspect(detail.identifier)}>Review skill for @{profile}</Row>
        ) : installed ? (
          <p role="status">
            Plugin installed for @{profile}. Check Apps & extensions for settings and any required restart.
          </p>
        ) : readonly ? (
          <p>Installation requires write access.</p>
        ) : (
          <InstallPlugin profile={profile} source={detail.identifier} catalogEntry done={() => done(true)} />
        )}
      </Section>
    )
  return (
    <>
      <AgentSearch label="Search skills, plugins and authors" value={query} change={choose(type)} />
      <div className="agent-actions left">
        <Select
          label="Listing type"
          value={kind}
          options={[
            ['', 'All types'],
            ['Plugin', 'Plugins'],
            ['Skill', 'Skills'],
          ]}
          change={(v) => {
            choose(filter)(v)
            pick('')
            select('')
          }}
        />
        <Select
          label="Catalog trust"
          value={trust}
          options={[['', 'All sources'], 'Official', 'Certified', 'Community']}
          change={choose(limit)}
        />
        <Select
          label="Sort catalog"
          value={sort}
          options={['Featured', 'Stars', 'Newest', 'Updated', 'Name']}
          change={choose(order)}
        />
        <Select
          label="Catalog category"
          value={category}
          options={[['', 'All categories'], ...categories]}
          change={choose(pick)}
        />
        {!!tags.length && (
          <Select
            label="Catalog tag"
            value={tag}
            options={[['', 'Tags and tools'], ...tags]}
            change={choose(select)}
          />
        )}
      </div>
      <Feedback {...market} />
      {market.value?.unavailable.map((w) => (
        <p key={w} role="alert">
          {w}
        </p>
      ))}
      <Section
        title={matches.length + ' results'}
        action={
          <button className="secondary" disabled={market.loading} onClick={() => reload((n) => n + 1)}>
            Refresh catalog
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
        {!matches.length && !market.loading && <Row>No matching skills or plugins.</Row>}
        {current > 1 && <Row action={() => go(current - 1)}>Previous page</Row>}
        {current * 20 < matches.length && <Row action={() => go(current + 1)}>Next page</Row>}
      </Section>
    </>
  )
}
