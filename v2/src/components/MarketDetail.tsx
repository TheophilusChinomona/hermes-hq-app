import { uiText } from '../shared/localization'
import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, Copy } from 'lucide-react'
import type { Listing } from '../../electron/marketplace'
import {
  hermesWords,
  installCommand,
  installNote,
  marketPage,
  platformWords,
  readmeText,
  relatedListings,
  skillBody,
  sourceNote,
  sourceWord,
  splitDisclosure,
  starWords,
} from '../shared/market'
import { fill } from '../shared/modelFallback'
import { useHQ, openOutside } from '../store'
import { CatalogEntry } from './CatalogEntry'
import { InstallPlugin } from './agent/InstallPlugin'
import { MarkdownBody } from './Message'
import { Button, copy, Dialog, Feedback, Row, Section, useResource } from './ui'
import './market.css'

export const outside = (url: string) => openOutside(url)
const chosen = ({ kind, identifier }: Listing) => ({ kind, identifier })
export const listingLine = (r: Listing) =>
  [
    r.kind === 'Skill' && r.tier !== 'Official' ? sourceWord(r.source) : uiText(r.tier),
    uiText(r.category),
    r.author,
    r.stars !== undefined && fill('%@ stars', starWords(r.stars)),
  ]
    .filter(Boolean)
    .join(' · ')

/** "Or from a terminal:" and the command, with Copy. */
export function TerminalCommand({ command }: { command: string }) {
  return (
    <Row
      detail={<code className="market-command">{command}</code>}
      right={
        <Button
          plain
          icon={Copy}
          size={15}
          label={uiText('Copy Command')}
          onClick={() => void copy(command)}
        />
      }
    >
      {uiText('Or from a terminal:')}
    </Row>
  )
}

/** The README, or the skill's own instructions, read inside HQ. */
function Reader({ entry, close }: { entry: Listing; close: () => void }) {
  const skill = entry.kind === 'Skill'
  const page = useResource(
    () => window.hq.call('marketReadme', chosen(entry)),
    [entry.kind, entry.identifier],
  )
  return (
    <Dialog
      header
      className="market-reader"
      label={skill ? entry.name : entry.name + ' README'}
      onClose={close}
    >
      <div className="dialog-body">
        <Feedback {...page} />
        {page.value !== undefined && (
          <div className="markdown">
            <MarkdownBody text={skill ? skillBody(page.value) : readmeText(page.value)} inert="linked" />
          </div>
        )}
      </div>
    </Dialog>
  )
}

function Picture({ entry }: { entry: Listing }) {
  const image = useResource(
    async () => (entry.image ? window.hq.call('marketPicture', chosen(entry)) : ''),
    [entry.kind, entry.identifier],
  )
  const [hidden, hide] = useState(false)
  // A page without its picture still says everything it needs to.
  if (!image.value || hidden) return null
  return (
    <img
      className="market-picture"
      src={image.value}
      alt={fill('Picture of %@', entry.name)}
      onError={() => hide(true)}
      onLoad={(e) => {
        if (e.currentTarget.naturalWidth < 64) hide(true)
      }}
    />
  )
}

export function MarketDetail({
  entry,
  rows,
  profile,
  back,
  open,
  inspect,
  allBy,
}: {
  entry: Listing
  rows: Listing[]
  profile: string
  back: () => void
  open: (entry: Listing) => void
  inspect: (id: string) => void
  allBy: (entry: Listing) => void
}) {
  const readonly = useHQ((s) => s.host?.readOnly)
  const [installed, done] = useState(false)
  const [reading, read] = useState(false)
  const [expanded, expand] = useState(false)
  const top = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    top.current?.scrollIntoView({ block: 'start' })
  }, [])
  const skill = entry.kind === 'Skill'
  const { about, disclosure } = skill
    ? { about: entry.description, disclosure: undefined }
    : splitDisclosure(entry.description)
  const long = about.length > 420
  const { all, more } = relatedListings(rows, entry)
  const note = installNote(entry)
  const version = [entry.version, entry.sha && fill('commit %@', entry.sha.slice(0, 7))]
    .filter(Boolean)
    .join(' · ')
  const facts: [string, string | undefined | false][] = skill
    ? [
        ['Made by', entry.author],
        ['Comes from', sourceWord(entry.source)],
        ['Kind', uiText(entry.category)],
        ['Tags', entry.tags.slice(0, 12).join(', ')],
      ]
    : [
        ['Made by', entry.author],
        ['Version', version],
        ['GitHub stars', entry.stars !== undefined && entry.stars.toLocaleString()],
        ['Works on', platformWords(entry.platforms)],
        ['Needs Hermes', hermesWords(entry.requiresHermes)],
        [entry.keys.length === 1 ? 'Key it needs' : 'Keys it needs', entry.keys.join(', ')],
        [
          'Tools it adds',
          entry.tags.length > 10
            ? fill('%@ and %@ more', entry.tags.slice(0, 10).join(', '), String(entry.tags.length - 10))
            : entry.tags.join(', '),
        ],
        [
          entry.updated && entry.updated !== entry.added ? 'Updated' : 'Listed',
          !!entry.updated && new Date(entry.updated).toLocaleDateString(),
        ],
      ]
  return (
    <div ref={top} className="market-detail">
      <Section title={entry.name}>
        <Row action={back}>{uiText('Back to catalog')}</Row>
        <Picture entry={entry} />
        <Row detail={listingLine(entry)}>{entry.identifier}</Row>
        {about && (
          <div className={'markdown market-about' + (long && !expanded ? ' short' : '')}>
            <MarkdownBody text={about} inert="linked" />
          </div>
        )}
        {long && (
          <button className="link market-more" onClick={() => expand(!expanded)}>
            {uiText(expanded ? 'Less' : 'More')}
          </button>
        )}
      </Section>
      <Section>
        {skill ? (
          <Row action={() => inspect(entry.identifier)}>Review skill for @{profile}</Row>
        ) : installed ? (
          <p role="status">
            Plugin installed for @{profile}. Check Apps & extensions for settings and any required restart.
          </p>
        ) : readonly ? (
          <p>{uiText('Installation requires write access.')}</p>
        ) : (
          <InstallPlugin profile={profile} source={entry.identifier} catalogEntry done={() => done(true)} />
        )}
        {!installed && note && <p className="settings-note">{note}</p>}
        <TerminalCommand command={installCommand(entry)} />
        {entry.readme && (
          <Row
            action={() => read(true)}
            detail={
              skill ? fill('The instructions @%@ follows when the skill is loaded.', profile) : undefined
            }
          >
            {uiText(skill ? 'Read the Skill' : 'Read the README')}
          </Row>
        )}
      </Section>
      {disclosure && (
        <Section title={uiText('What It Shares')}>
          <div className="markdown market-about">
            <MarkdownBody text={disclosure} inert="linked" />
          </div>
          <p className="settings-note">{uiText('From the plugin’s catalog listing, which Nous checks.')}</p>
        </Section>
      )}
      <Section title={uiText('Details')}>
        {facts.map(
          ([label, value]) =>
            value && (
              <Row key={label} detail={<span className="market-fact">{value}</span>}>
                {uiText(label)}
              </Row>
            ),
        )}
        {!skill && (
          <Row
            detail={entry.source}
            right={<ArrowUpRight size={15} className="muted" />}
            action={() => outside(entry.source)}
          >
            {uiText('Source')}
          </Row>
        )}
        {entry.docs && (
          <Row
            right={<ArrowUpRight size={15} className="muted" />}
            detail={entry.docs}
            action={() => outside(entry.docs)}
          >
            {uiText('Learn More')}
          </Row>
        )}
        <Row right={<ArrowUpRight size={15} className="muted" />} action={() => outside(marketPage(entry))}>
          {uiText('See in the Hermes Marketplace')}
        </Row>
        <p className="settings-note">{sourceNote(entry)}</p>
      </Section>
      {more.length > 0 && (
        <Section
          title={skill ? fill('More %@ Skills', uiText(entry.category)) : fill('More by %@', entry.author)}
        >
          {more.map((row) => (
            <CatalogEntry
              key={row.identifier}
              slug={row.identifier}
              name={row.name}
              skill={skill}
              detail={listingLine(row)}
              action={() => open(row)}
            />
          ))}
          {!skill && all.length > more.length + 1 && (
            <Row right={<small>{all.length}</small>} action={() => allBy(entry)}>
              {fill('All by %@', entry.author)}
            </Row>
          )}
        </Section>
      )}
      {reading && <Reader entry={entry} close={() => read(false)} />}
    </div>
  )
}
