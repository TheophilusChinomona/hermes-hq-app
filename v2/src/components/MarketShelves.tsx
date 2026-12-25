import { uiText } from '../shared/localization'
import type { ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { Listing } from '../../electron/marketplace'
import {
  chatApps,
  featuredPicks,
  marketWebsite,
  nousSkills,
  pluginGuide,
  qualityOfLife,
  spotlight,
} from '../shared/market'
import { fill } from '../shared/modelFallback'
import { openAgent } from '../store'
import { CatalogEntry } from './CatalogEntry'
import { listingLine, outside } from './MarketDetail'
import { Row, Section } from './ui'

export type Narrow = { kind: Listing['kind']; category?: string; query?: string }

/** The Marketplace's themed shelves, shown until something is searched or filtered. */
export function MarketShelves({
  rows,
  profile,
  open,
  narrow,
  ours,
}: {
  rows: Listing[]
  profile: string
  open: (entry: Listing) => void
  narrow: (to: Narrow) => void
  ours: ReactNode
}) {
  const shelf = (title: string, about: string, list: Listing[], all?: [string, number | undefined, Narrow]) =>
    list.length > 0 && (
      <Section title={title}>
        {about && <p className="settings-note">{about}</p>}
        {list.map((row) => (
          <CatalogEntry
            key={row.identifier}
            slug={row.identifier}
            name={row.name}
            skill={row.kind === 'Skill'}
            detail={listingLine(row)}
            action={() => open(row)}
          />
        ))}
        {all && (
          <Row
            right={all[1] ? <small>{all[1].toLocaleString()}</small> : undefined}
            action={() => narrow(all[2])}
          >
            {all[0]}
          </Row>
        )}
      </Section>
    )
  const star = spotlight(rows),
    skills = nousSkills(rows)
  const messaging = rows.filter((row) => row.kind === 'Plugin' && row.category === 'Messaging').length
  return (
    <>
      {shelf(uiText('Featured plugins'), '', featuredPicks(rows).slice(0, 3))}
      {ours}
      {shelf(
        uiText('Quality of Life Improvements'),
        uiText('The most-starred desktop and tool plugins in the catalog.'),
        qualityOfLife(rows),
        [uiText('See all quality of life plugins'), undefined, { kind: 'Plugin', category: 'Tools' }],
      )}
      {star &&
        shelf(
          fill('Spotlight: %@', star.maker),
          fill(
            '%@ picks from the community maintainer with the most plugins in the catalog.',
            String(star.picks.length),
          ),
          star.picks,
          [fill('All by %@', star.maker), undefined, { kind: 'Plugin', query: star.maker }],
        )}
      {shelf(
        uiText('Skills from Nous'),
        uiText('Ready-made know-how your bots load when a task needs it.'),
        skills.slice(0, 4),
        [uiText('See All Skills'), rows.filter((row) => row.kind === 'Skill').length, { kind: 'Skill' }],
      )}
      <Section title={uiText('Talk to Hermes Anywhere')}>
        <p className="settings-note">
          {uiText(
            'Chat where you already are. Set each one up in Messaging, or add more chat apps with a plugin.',
          )}
        </p>
        {chatApps.map(([name, detail]) => (
          <CatalogEntry
            key={name}
            slug={name === 'Discord' ? 'discordbot' : name}
            name={name}
            detail={uiText(detail)}
            action={() => openAgent('channels', 'catalog', profile)}
          />
        ))}
        {messaging > 0 && (
          <Row
            right={<small>{messaging.toLocaleString()}</small>}
            action={() => narrow({ kind: 'Plugin', category: 'Messaging' })}
          >
            {uiText('Messaging Plugins')}
          </Row>
        )}
      </Section>
      <Section title={uiText('Developer?')}>
        <Row
          right={<ArrowUpRight size={15} className="muted" />}
          detail={uiText('Build a plugin or a skill for Hermes and send it to Nous to be listed.')}
          action={() => outside(pluginGuide)}
        >
          {uiText('Make a Hermes Plugin')}
        </Row>
        <Row right={<ArrowUpRight size={15} className="muted" />} action={() => outside(marketWebsite)}>
          {uiText('Open the Marketplace Website')}
        </Row>
      </Section>
    </>
  )
}
