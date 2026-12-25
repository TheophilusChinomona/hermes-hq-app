import { LoaderCircle, MessageCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { uiText } from '../shared/localization'
import type { PullState } from '../shared/pullStatus'
import { PullGlyph, stateWord } from './PullMark'
import { Dialog, Row, Section } from './ui'

const changes: [PullState, string][] = [
  ['none', 'No branch or pull request from this chat yet.'],
  ['draft', 'On a branch that isn’t merged yet, or a draft pull request.'],
  ['open', 'A pull request is open for review.'],
  ['merged', 'The changes are merged into main.'],
  ['closed', 'Closed without merging, or marked closed by you.'],
  ['unknown', 'Couldn’t be checked, or the chat’s branch isn’t in a linked repository.'],
]
const activity: [string, string, ReactNode][] = [
  ['Needs you', 'The chat is waiting for your input.', <MessageCircle size={16} className="needs-you" />],
  ['New', 'There’s an unread update in the chat.', <span className="unread-dot" />],
  ['Working', 'The Bot is working in the chat.', <LoaderCircle size={16} />],
]

/** What the marks on a project's page mean, drawn as the rows draw them. */
export function ProjectIconGuide({ coding, close }: { coding: boolean; close: () => void }) {
  return (
    <Dialog header label={uiText('Icon Guide')} onClose={close}>
      <div className="dialog-body move-list icon-guide">
        {coding && (
          <>
            <Section title={uiText('Code changes')}>
              {changes.map(([state, words]) => (
                <Row
                  key={state}
                  detail={uiText(words)}
                  leading={
                    <span className="pull-mark" data-state={state} aria-hidden="true">
                      <PullGlyph state={state} />
                    </span>
                  }
                >
                  {stateWord(state)}
                </Row>
              ))}
            </Section>
            <p>{uiText('Counts include only available PR statuses.')}</p>
          </>
        )}
        <Section title={uiText('Chat activity')}>
          {activity.map(([title, words, mark]) => (
            <Row
              key={title}
              detail={uiText(words)}
              leading={
                <span className="guide-mark" aria-hidden="true">
                  {mark}
                </span>
              }
            >
              {uiText(title === 'New' && uiText('New') !== 'New' ? 'Unread' : title)}
            </Row>
          ))}
        </Section>
      </div>
    </Dialog>
  )
}
