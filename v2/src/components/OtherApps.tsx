import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { uiText } from '../shared/localization'
import { appNames, sourceName, type OtherApps } from '../shared/chatSource'
import { faceSize } from './Face'
import { PlatformMark } from './PlatformMark'
import { Button, Section } from './ui'

/** One row for the chats that live in Telegram, Slack and the like. */
export function OtherAppsRow({
  apps,
  stamp,
  open,
}: {
  apps: OtherApps<unknown>
  stamp: string
  open: () => void
}) {
  const { sources } = apps,
    shown = sources.slice(0, 4)
  return (
    <button className="session-conversation other-apps-row" onClick={open}>
      <span
        className="platform-stack"
        aria-hidden="true"
        style={{ width: faceSize.inline, height: faceSize.inline }}
      >
        {shown.map((source) => (
          <PlatformMark key={source} source={source} size={shown.length === 1 ? faceSize.inline : 11} />
        ))}
      </span>
      <span className="session-copy">
        <span className="session-subject ellipsis">{uiText('Other apps')}</span>
        {stamp && <time dateTime={new Date(apps.newest).toISOString()}>{stamp}</time>}
        <span className="session-summary ellipsis">
          {apps.waiting && (
            <>
              <span className="needs-you">{uiText('Needs you')}</span>
              {' · '}
            </>
          )}
          {appNames(sources)} · {apps.total} {uiText(apps.total === 1 ? 'chat' : 'chats')}
        </span>
      </span>
      <ChevronRight className="muted" size={16} aria-hidden="true" />
    </button>
  )
}

/** Those chats by app, the app with the newest chat first. */
export function OtherAppsPage<T>({
  apps,
  back,
  render,
}: {
  apps?: OtherApps<T>
  back: () => void
  render: (entry: T, group: string, entries: T[]) => ReactNode
}) {
  return (
    <>
      <div className="project-heading">
        <Button autoFocus plain label={uiText('Back to chats')} icon={ChevronLeft} onClick={back} />
        <span role="heading" aria-level={3} className="ellipsis">
          {uiText('Other apps')}
        </span>
      </div>
      {apps?.sections.map(({ source, entries }) => (
        <Section
          key={source}
          title={
            <span className="platform-title">
              <PlatformMark source={source} />
              {sourceName(source)}
            </span>
          }
        >
          {entries.map((entry) => render(entry, sourceName(source), entries))}
        </Section>
      ))}
      {!apps && (
        <p className="session-index-note" role="status">
          {uiText('No chats from other apps.')}
        </p>
      )}
    </>
  )
}
