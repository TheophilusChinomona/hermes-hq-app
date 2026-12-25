import { uiText } from '../shared/localization'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Listing } from '../../electron/marketplace'
import { pluginSource } from '../shared/checkins'
import { brainPlugin } from '../shared/gbrain'
import { clearMarketLink, useLinkedListing } from '../marketLinks'
import { useHQ } from '../store'
import { AgentSearch } from './agent/Config'
import { InstallPlugin } from './agent/InstallPlugin'
import { CatalogEntry } from './CatalogEntry'
import { outside, listingLine as tier, MarketDetail, TerminalCommand } from './MarketDetail'
import { MarketShelves, type Narrow } from './MarketShelves'
import { publisherCounts, sourceWord } from '../shared/market'
import { Feedback, Row, Section, Select, useResource } from './ui'
const choices = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b))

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
  const [source, from] = useState('')
  function toggle(key: keyof typeof facets, value: string) {
    if (!value) return
    const list = facets[key]
    refine({ ...facets, [key]: list.includes(value) ? list.filter(v => v !== value) : [...list, value] })
    go(1)
  }
  const [hq, viewHQ] = useState<HQEntry>()
  const [sort, order] = useState('Featured')
  const [page, go] = useState(1)
  const [opened, pick] = useState<Listing>()
  const linked = useLinkedListing(market.value?.rows, !market.loading)
  const detail = opened ?? linked.listing
  // Leaving the entry a link asked for also ends the link.
  const open = (entry?: Listing) => {
    if (!entry) clearMarketLink()
    pick(entry)
  }
  // Back returns to the same place in the list.
  const top = useRef<HTMLDivElement>(null)
  const place = useRef(0)
  const scroller = () => top.current?.closest<HTMLElement>('.dialog-body')
  const show = (entry: Listing) => {
    place.current = scroller()?.scrollTop ?? 0
    open(entry)
  }
  useLayoutEffect(() => {
    if (detail) return
    if (place.current) scroller()?.scrollTo(0, Math.max(0, place.current))
    place.current = 0
  }, [detail])
  const [installed, done] = useState(false)
  const readonly = useHQ((s) => s.host?.readOnly)
  const { categories, tags } = useMemo(() => {
    const data = (market.value?.rows || []).filter((r) => !kind || r.kind === kind)
    return { categories: choices([...data.map((r) => r.category), ...(kind === 'Skill' ? [] : hqEntries.map(r => r.category))]), tags: choices(data.flatMap((r) => r.tags)) }
  }, [market.value, kind])
  const publishers = useMemo(() => publisherCounts(market.value?.rows || []), [market.value])
  /** A shelf's See All: the page itself narrows, and its own filters say so and undo it. */
  const narrow = (to: Narrow) => {
    place.current = -1
    scroller()?.scrollTo(0, 0)
    open(undefined)
    filter(to.kind)
    from('')
    type(to.query ?? '')
    refine({ trust: [], category: to.category ? [to.category] : [], tag: [] })
    order('Featured')
    go(1)
  }
  const matches = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/)
    const result = (market.value?.rows || []).filter((r) => {
      if (
        (kind && kind !== r.kind) ||
        (source && (r.kind !== 'Skill' || r.source !== source)) ||
        (trust.length && !trust.includes(r.tier)) ||
        (category.length && !category.includes(r.category)) ||
        (tag.length && !tag.some(t => r.tags.includes(t)))
      )
        return false
      const label = [r.name, r.author, r.category, r.source, r.kind === 'Skill' && sourceWord(r.source), r.identifier, r.description, ...r.tags]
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
  }, [query, market.value, kind, trust, category, tag, sort, source])
  const current = Math.min(page, Math.max(1, Math.ceil(matches.length / 20)))
  const choose = (set: (v: string) => void) => (v: string) => {
    set(v)
    go(1)
  }
  const ours = kind === 'Skill' || source || trust.length || tag.length ? [] : hqEntries.filter(item =>
    (!category.length || category.includes(item.category)) && query.trim().toLowerCase().split(/\s+/)
      .every(word => ['HQ', item.name, item.identifier, item.category, item.description].join(' ').toLowerCase().includes(word)))
  const browsing = !query.trim() && !kind && !trust.length && !category.length && !tag.length && sort === 'Featured' && current === 1
  const fromHQ = ours.length > 0 && <Section title={uiText("From HQ")}>
        {ours.map(item => <Row key={item.identifier} detail={item.category + ' · Beta'} action={() => viewHQ(item)}>{item.name}</Row>)}
        <p className="gateway-text">{uiText("HQ publishes these plugins separately. Nous has not reviewed them.")}</p>
      </Section>
  if (hq) return <Section title={hq.name + ' · HQ beta'}>
    <Row action={() => { viewHQ(undefined); done(false) }}>{uiText("Back to catalog")}</Row>
    <p className="gateway-text">{hq.description}</p>
    <Row detail={hq.identifier}>{uiText("HQ source · Outside the Nous review program")}</Row>
    {installed ? <p role="status">Installed for @{profile}. Check whether Hermes needs a restart.</p> :
      !readonly && <InstallPlugin profile={profile} source={hq.identifier} done={() => done(true)} />}
    <TerminalCommand command={'hermes plugins install ' + hq.identifier} />
    <Row action={() => outside('https://github.com/' + hq.identifier.split('/').slice(0, 2).join('/') + '/tree/HEAD/' + hq.identifier.split('/').slice(2).join('/'))}>{uiText('See It on GitHub')}</Row>
  </Section>
  if (detail) return <MarketDetail key={detail.kind + detail.identifier} entry={detail} rows={market.value?.rows ?? []} profile={profile}
    back={() => open(undefined)} open={open} inspect={inspect} allBy={(entry) => narrow({ kind: 'Plugin', query: entry.author })} />
  return (
    <>
      <div ref={top} />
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
            from('')
          }}
        />
        {kind === 'Skill' && publishers.length > 0 && (
          <Select
            label={uiText("Publisher")}
            value={source}
            options={[['', uiText("All Publishers")], ...publishers.map(([id, count]): [string, string] => [id, sourceWord(id) + ' (' + count + ')'])]}
            change={(v) => {
              choose(from)(v)
              refine({ ...facets, category: [] })
            }}
          />
        )}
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
        {!!(trust.length || category.length || tag.length || source) &&
          <button className="link" onClick={() => { refine({ trust: [], category: [], tag: [] }); from(''); go(1) }}>{uiText("Clear filters")}</button>}
      </div>
      <Feedback {...market} />
      {linked.missing && <p role="alert">{uiText("“%@” isn’t in the Hermes Marketplace.").replace('%@', () => linked.missing!)}</p>}
      {browsing && <>
        <p className="agent-banner">Review the source and permissions before installing for @{profile}.</p>
        <MarketShelves rows={market.value?.rows ?? []} profile={profile} open={show} narrow={narrow} ours={fromHQ} />
      </>}
      {!browsing && fromHQ}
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
            action={() => show(r)}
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
