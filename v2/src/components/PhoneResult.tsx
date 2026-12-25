import { useState } from 'react'
import {
  Check,
  ChevronRight,
  Copy,
  Hash,
  Phone,
  PhoneMissed,
  PhoneOff,
  Voicemail,
  X,
  type LucideIcon,
} from 'lucide-react'
import { uiText } from '../shared/localization'
import {
  phoneOutcomeTitle,
  phoneResultCall,
  phoneResultDisplay,
  phoneResultMark,
  phoneResultSubtitle,
  phoneResultTitle,
  phoneShown,
  type PhoneMark,
  type PhoneResultCard,
} from '../shared/phoneCards'
import type { Message } from '../shared/types'
import { get, openPhone } from '../store'
import { Dialog, Menu, Row, Section, copy, keyboardContext, type MenuPoint } from './ui'
import './phone.css'

const marks: Record<PhoneMark, LucideIcon> = {
  success: Check,
  voicemail: Voicemail,
  missed: PhoneMissed,
  failed: X,
  ended: PhoneOff,
}

/** What the message itself says, for a call this Mac has no record of. */
function StoredResult({ card, close }: { card: PhoneResultCard; close: () => void }) {
  return (
    <Dialog header label={uiText('Call Summary')} className="phone-dialog" onClose={close}>
      <div className="dialog-body">
        <strong>{phoneOutcomeTitle(card, uiText)}</strong>
        <p className="hint">{[card.name, phoneShown(card.number)].filter(Boolean).join(' · ')}</p>
        {card.goal && (
          <Section title={uiText('Goal')}>
            <Row className="phone-words">{card.goal}</Row>
          </Section>
        )}
        {card.summary && (
          <Section title={uiText('What happened')}>
            <Row className="phone-words">{card.summary}</Row>
          </Section>
        )}
        {card.questions.length > 0 && (
          <Section title={uiText('You were asked')}>
            {card.questions.map((line, i) => (
              <Row key={i} className="phone-words">
                {line}
              </Row>
            ))}
          </Section>
        )}
        <Section title={uiText('Transcript')}>
          {card.transcript.length ? (
            <div className="phone-transcript">
              {card.transcript.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          ) : (
            <Row>{uiText('Nothing was said.')}</Row>
          )}
        </Section>
      </div>
    </Dialog>
  )
}

/** A finished call in the chat that asked for it. It opens the call, and its menu copies the summary or the number. */
export function PhoneResult({
  card,
  source,
  chatKey,
}: {
  card: PhoneResultCard
  source: Message
  chatKey: string
}) {
  const [at, menu] = useState<MenuPoint>()
  const [stored, show] = useState(false)
  const Mark = marks[phoneResultMark(card)]
  async function open() {
    const thread = get().threads[chatKey]
    const history =
      thread?.sid && get().host?.engine !== 'openclaw' && chatKey === get().key
        ? await window.hq
            .call('phone', { profile: thread.profile, sid: thread.sid, action: 'history' })
            .catch(() => undefined)
        : undefined
    const call = phoneResultCall(card, history?.calls ?? [], source.time)
    if (call && get().key === chatKey && get().threads[chatKey]?.sid === thread?.sid && !get().modal)
      openPhone(chatKey, undefined, call.id)
    else show(true)
  }
  return (
    <>
      <button
        className="phone-result-card"
        aria-label={phoneResultTitle(card, uiText) + '. ' + phoneResultSubtitle(card)}
        aria-description={uiText('Opens the call')}
        onClick={() => void open()}
        onKeyDown={keyboardContext}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          menu({ x: e.clientX, y: e.clientY, trigger: e.currentTarget })
        }}
      >
        <span className="phone-mark" data-mark={phoneResultMark(card)}>
          <Mark size={17} />
        </span>
        <span className="phone-result-words">
          <strong>{phoneResultTitle(card, uiText)}</strong>
          <small>{phoneResultSubtitle(card)}</small>
        </span>
        <ChevronRight size={16} />
      </button>
      {at && (
        <Menu
          at={at}
          close={() => menu(undefined)}
          items={[
            { label: uiText('Open'), icon: Phone, action: () => void open() },
            {
              label: uiText('Copy Summary'),
              icon: Copy,
              action: () => void copy(card.summary || phoneResultDisplay(card)),
            },
            { label: uiText('Copy Number'), icon: Hash, action: () => void copy(card.number) },
          ]}
        />
      )}
      {stored && <StoredResult card={card} close={() => show(false)} />}
    </>
  )
}
