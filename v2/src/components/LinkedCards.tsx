import { Fragment, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, BadgeCheck, ClipboardList, Copy, Image, ShoppingBasket } from 'lucide-react'
import { noPayments, paymentsAvailable } from '../shared/payments'
import {
  comparisonTerms,
  cardChoices,
  expiresAt,
  extraDetails,
  orderLabels,
  selectedOptions,
  slackDraft,
} from '../shared/cardActions'
import { alertDestination, draftHeaders, word, words, type Card, type CardChoice } from '../shared/chatCards'
import { groceryOrder, quantityEntry } from '../shared/groceryOrder'
import { errorText, record } from '../shared/identity'
import type { LinkedRow } from '../shared/linkedBots'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { bareChoice } from '../shared/questions'
import { shareText, toast, useHQ } from '../store'
import { ChangedFiles } from './ChangedFiles'
import { GroceryOrder, type Quantities } from './GroceryOrder'
import { LinkedFileChip } from './LinkedFileViewer'
import { useLinkedReading } from './linkedReading'
import { cardBrand } from '../shared/appBrand'
import { CardBrand } from './CardBrand'
import { isOfferList } from '../shared/offerFacts'
import { OfferList } from './OfferList'
import { CardDetail, CompareOffers, detailsText, glyphs, openOffer, OrderLinks } from './ResultCards'
import { Button, copy, Select, Spinner } from './ui'

type Entry = NonNullable<LinkedRow['cards']>[number]
const comparable = ['shopping', 'flight', 'hotel']

/** The results in one message of a linked chat, drawn like the ones from a Bot on this gateway. */
export function LinkedCards({ row, history }: { row: LinkedRow; history: Card[] }) {
  const { suggest, writable } = useLinkedReading()
  const entries = (row.cards ?? []).filter((entry) => entry.card)
  const cards = entries.map((entry) => entry.card!)
  if (cards.length && cards.every((card) => card.kind === 'files'))
    return <ChangedFiles cards={cards} chatKey="" source={{ id: row.id ?? '' }} linked />
  const { kind, data } = cards[0] ?? {}
  const followUps = writable ? words(data?.followUps).slice(0, 3) : []
  const draw = (entry: Entry, i: number, page = false) => (
    <Fragment key={entry.id ?? i}>
      {entry.card!.before && <p className="step-note">{entry.card!.before}</p>}
      <LinkedCard
        entry={entry}
        previous={entry.previous === undefined ? undefined : cards[entry.previous]}
        history={history}
        page={page}
      />
      {entry.card!.after && <p className="step-note">{entry.card!.after}</p>}
    </Fragment>
  )
  return (
    <div className="result-stack">
      {cards.length > 1 && comparable.includes(kind!) && cards.every((card) => card.kind === kind) && (
        <CompareOffers cards={cards} />
      )}
      {isOfferList(cards) ? (
        <OfferList cards={cards} status={(i) => entries[i].status} page={(i) => draw(entries[i], i, true)} />
      ) : (
        entries.map((entry, i) => draw(entry, i))
      )}
      {row.text && (
        <details className="result-more">
          <summary>{uiText('Show original')}</summary>
          <p className="step-note">{row.text}</p>
        </details>
      )}
      {followUps.length > 0 && (
        <div className="result-actions">
          {followUps.map((value, i) => (
            <button className="secondary" key={i} onClick={() => suggest(value)}>
              {value}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function LinkedCard({
  entry,
  previous,
  history,
  page,
}: {
  entry: Entry
  previous?: Card
  history: Card[]
  page?: boolean
}) {
  const card = entry.card!
  const brand = cardBrand(card)
  const grocery = groceryOrder(card)
  const [changes, change] = useState<Quantities>({})
  const [editable, allow] = useState(false)
  const Icon = grocery ? ShoppingBasket : glyphs[card.kind] || ClipboardList
  if (card.image?.pending)
    return (
      <article className="result-card image" aria-label={card.overline}>
        <header>
          <Image size={16} />
          <span className="result-overline" role="status">
            {card.overline}
          </span>
        </header>
        <div className="image-pending" style={{ aspectRatio: card.image.aspect }}>
          <Spinner size={22} />
        </div>
      </article>
    )
  return (
    <article className={'result-card ' + card.kind} aria-label={card.overline}>
      <header>
        <CardBrand brand={brand} icon={Icon} />
        <span className="result-overline">
          {card.overline}
          {grocery && ` · ${grocery.count} ${grocery.count === 1 ? 'item' : 'items'}`}
        </span>
        <Button
          plain
          icon={Copy}
          size={14}
          label={uiText('Copy result')}
          onClick={() => void copy(detailsText(card))}
        />
      </header>
      <div className="result-text">
        <h3>{card.title}</h3>
        {grocery ? (
          <GroceryOrder card={card} grocery={grocery} changes={changes} change={change} editable={editable} />
        ) : (
          <>
            {card.details.length > 0 && (
              <ul>
                {card.details.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            {card.amount && <strong className="result-price">{card.amount}</strong>}
          </>
        )}
        {card.body && <p>{card.body}</p>}
        {card.note && !grocery && <small>{card.note}</small>}
      </div>
      <CardDetail card={card} page={page} />
      {card.kind === 'order' && <OrderLinks card={card} history={history} />}
      {card.link && (
        <button className="result-link" onClick={() => openOffer(card.link!)}>
          {uiText('Open')} {new URL(card.link).hostname} <ArrowUpRight size={14} />
        </button>
      )}
      {entry.photo && <LinkedFileChip file={entry.photo} />}
      {['task', 'offer', 'goal'].includes(card.kind) ? (
        <small>{uiText('Review this item on the gateway that owns Tasks.')}</small>
      ) : entry.id && entry.status !== undefined ? (
        <LinkedChoices
          card={card}
          id={entry.id}
          status={entry.status}
          previous={previous}
          previousIndex={entry.previous}
          changes={grocery ? changes : {}}
          reset={() => change({})}
          allow={allow}
        />
      ) : null}
    </article>
  )
}

// Rerender when an offer runs out, so its buttons never outlive it.
function useExpired(card: Card) {
  const at = expiresAt(card)
  const [, tick] = useState(0)
  useEffect(() => {
    const left = at - Date.now()
    if (!Number.isFinite(left) || left <= 0) return
    let timer: ReturnType<typeof setTimeout>
    const wait = () => {
      const left = at - Date.now()
      if (left <= 0) tick((n) => n + 1)
      else timer = setTimeout(wait, Math.min(left, 2147483647))
    }
    wait()
    return () => clearTimeout(timer)
  }, [at])
  return at <= Date.now()
}

function LinkedChoices({
  card,
  id,
  status: known,
  previous,
  previousIndex,
  changes,
  reset,
  allow,
}: {
  card: Card
  id: string
  status: string
  previous?: Card
  previousIndex?: number
  changes: Quantities
  reset: () => void
  allow: (editable: boolean) => void
}) {
  const { answer: submit, busy, writable, waiting, canQueue } = useLinkedReading()
  const mac = useHQ((s) => s.host?.platform === 'darwin')
  const expired = useExpired(card)
  const status = known || (expired ? 'Expired' : '')
  const [selected, select] = useState<CardChoice>()
  const [entry, edit] = useState('')
  const [picks, pick] = useState('')
  const [answers, enter] = useState<string[]>([])
  const [error, fail] = useState('')
  const [sending, wait] = useState(false)
  const [opened, visit] = useState(false)
  const group = useRef<HTMLDivElement>(null)
  const choices = cardChoices(card, previous)
  const slack = slackDraft(card)
  const questions = card.kind === 'clarify' ? words(card.data.questions) : []
  const multiple = questions.length > 1
  const disabled = busy || sending || !writable || (waiting && !canQueue)
  const editable =
    !disabled && !waiting && !status && !selected && choices.some((choice) => choice.action === 'pay')
  useEffect(() => allow(editable), [allow, editable])
  useEffect(() => {
    // A settled request must not leave its form open.
    if (status) select(undefined)
  }, [status])
  useEffect(() => {
    if (selected) group.current?.querySelector<HTMLElement>('textarea,button')?.focus({ preventScroll: true })
  }, [selected])

  async function run(request: Parameters<typeof submit>[0]) {
    if (disabled) return false
    wait(true)
    fail('')
    try {
      return !!(await submit(request))
    } catch (reason) {
      fail(errorText(reason))
      return false
    } finally {
      wait(false)
    }
  }
  async function send(choice: CardChoice, value: string) {
    if (status || (waiting && (card.kind === 'order' || choice.action === 'book'))) return
    if (await run({ action: 'card', card: id, choice: choice.action, entry: value, previous: previousIndex }))
      select(undefined)
  }

  if (card.kind === 'order' && (card.orderUnavailable || (choices.length > 0 && status === 'Expired'))) {
    const { pay, cancel } = orderLabels(card)
    return (
      <>
        <small className="result-receipt">
          {card.orderUnavailable
            ? 'Order status unavailable. Check the order before trying again.'
            : uiText('Expired · Request a new total')}
        </small>
        <div className="result-actions">
          {!card.totalMismatch && paymentsAvailable() && (
            <button type="button" className="secondary" disabled>
              {pay}
            </button>
          )}
          <button type="button" className="secondary" disabled>
            {cancel}
          </button>
        </div>
      </>
    )
  }
  if (!choices.length)
    return card.kind === 'order' ? (
      <small className="result-receipt">
        {card.orderClosed
          ? 'Check the existing order before trying again.'
          : 'This order is no longer available. Request a new total.'}
      </small>
    ) : null
  if (status === 'Earlier request')
    return (
      <details className="result-more">
        <summary>{uiText('Earlier request')}</summary>
        <small>{uiText('Ask the Bot to confirm this is still current.')}</small>
      </details>
    )
  if (status)
    return (
      <small className="result-receipt" data-keep-history={!!(sending || error || opened) || undefined}>
        <BadgeCheck size={14} />
        {uiText(status)}
        {card.approval && paymentsAvailable() &&
          status === 'Sent to ' + card.approval.service + ' for approval' &&
          !expired &&
          !waiting && (
            <button
              type="button"
              className="result-link"
              disabled={disabled}
              onClick={() =>
                void run({ action: 'checkout', card: id }).then((done) => {
                  if (done) visit(true)
                })
              }
            >
              {uiText('Continue at %@').replace('%@', () => card.approval!.target)}
            </button>
          )}
        {opened && (
          <span role="status">
            {uiText('Check the service for the outcome. Opening the page does not confirm payment.')}
          </span>
        )}
        {error && <span role="alert">{errorWords(error)}</span>}
      </small>
    )

  const cart = quantityEntry(changes)
  const release = cart ? choices.find((choice) => choice.action === 'cancel') : undefined
  const options = card.kind === 'shopping' ? selectedOptions(card, picks) : []
  const blocked = waiting && (card.kind === 'order' || selected?.action === 'book')
  const recipient = card.kind === 'draft' ? card.data : record(card.data.reply_to)
  const offered = (index: number) => {
    const all = card.data.offered
    const labels = words(Array.isArray(all) ? all[index] : undefined)
    return (
      labels.length > 0 && (
        <div className="result-actions" role="group" aria-label={questions[index]}>
          {labels.map((label, i) => (
            <button
              key={i}
              type="button"
              className="secondary"
              disabled={sending}
              onClick={() =>
                multiple
                  ? enter((old) => questions.map((_, j) => (j === index ? bareChoice(label) : old[j] || '')))
                  : edit(bareChoice(label))
              }
            >
              {label}
            </button>
          ))}
        </div>
      )
    )
  }
  return (
    <div
      ref={group}
      className="result-choice"
      data-keep-history={!!(selected || entry || answers.length || error || sending) || undefined}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !selected || sending) return
        e.preventDefault()
        e.stopPropagation()
        select(undefined)
      }}
    >
      {slack && !selected && (
        <>
          {slack.file && <strong>File to choose · {slack.file}</strong>}
          {slack.note && <small>{slack.note}</small>}
        </>
      )}
      {selected ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (selected.action !== 'share')
              return void send(
                selected,
                multiple ? JSON.stringify(answers) : card.kind === 'shopping' ? picks : entry,
              )
            if (mac && slack?.file)
              void window.hq.call('shareText', { text: entry, chooseFile: true }).catch(toast)
            else void shareText(entry).catch(toast)
          }}
        >
          <strong>{selected.label}</strong>
          {[...comparable, 'order'].includes(card.kind) && (
            <p>
              {[
                card.overline,
                card.title,
                card.amount,
                ...(groceryOrder(card)
                  ? [word(card.data, 'pickup'), word(card.data, 'pay_with', 'payWith')]
                  : [
                      ...card.details,
                      ...comparisonTerms(card, picks),
                      ...extraDetails(card),
                      card.note,
                      card.link,
                    ]),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          {card.kind === 'alert' && <small>{alertDestination(card.data)}</small>}
          {(selected.action === 'send' || selected.action.endsWith(' send')) && (
            <small>
              {[
                word(recipient, 'app') || word(card.data, 'app'),
                word(recipient, 'to') && 'To ' + word(recipient, 'to'),
                word(recipient, 'from') && 'From ' + word(recipient, 'from'),
                ...draftHeaders(recipient).lines,
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
          {multiple ? (
            questions.map((question, i) => (
              <Fragment key={i}>
                <label>
                  {question}
                  <textarea
                    rows={2}
                    className="field"
                    disabled={sending}
                    value={answers[i] ?? ''}
                    onChange={(e) => {
                      const { value } = e.target
                      enter((old) => questions.map((_, j) => (j === i ? value : old[j] || '')))
                    }}
                  />
                </label>
                {offered(i)}
              </Fragment>
            ))
          ) : selected.input ? (
            <>
              <label>
                {selected.input}
                <textarea
                  aria-label={selected.input}
                  rows={4}
                  className="field"
                  disabled={sending}
                  value={entry}
                  onChange={(e) => edit(e.target.value)}
                />
              </label>
              {card.kind === 'clarify' && offered(0)}
            </>
          ) : (
            <p>{selected.text}</p>
          )}
          {error && <p role="alert">{errorWords(error)}</p>}
          {blocked && (
            <small>{uiText('Wait for the current reply and queued messages before confirming.')}</small>
          )}
          <div className="result-actions">
            <button type="button" disabled={sending} className="secondary" onClick={() => select(undefined)}>
              {uiText('Back')}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={
                selected.action === 'share'
                  ? !entry.trim()
                  : disabled ||
                    blocked ||
                    (multiple
                      ? questions.some((_, i) => !answers[i]?.trim())
                      : !!selected.input && !entry.trim())
              }
            >
              {sending ? uiText('Sending…') : selected.confirm}
            </button>
          </div>
        </form>
      ) : (
        <div className="result-actions">
          {options.map(
            (option, i) =>
              option.values.length > 1 && (
                <div key={option.name}>
                  <span>{option.name} </span>
                  <Select
                    label={option.name}
                    options={option.values}
                    value={option.value}
                    disabled={disabled}
                    change={(value) =>
                      pick(JSON.stringify(options.map((o, j) => (i === j ? value : o.value))))
                    }
                  />
                </div>
              ),
          )}
          {release ? (
            <>
              <button type="button" className="secondary" disabled={sending} onClick={reset}>
                {uiText('Undo changes')}
              </button>
              <button
                type="button"
                className="primary"
                disabled={disabled || waiting}
                onClick={() => void send(release, cart)}
              >
                {sending ? uiText('Sending…') : uiText('Update cart')}
              </button>
            </>
          ) : (
            <>
              {slack && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    edit(card.body ?? '')
                    select({
                      action: 'share',
                      label: uiText('Share…'),
                      text: card.body ?? '',
                      confirm: uiText('Share…'),
                      input: uiText('Message'),
                    })
                  }}
                >
                  {uiText('Share…')}
                </button>
              )}
              {choices.map((choice) => (
                <button
                  key={choice.action}
                  disabled={disabled}
                  className={groceryOrder(card) && choice.action === 'pay' ? 'primary' : 'secondary'}
                  onClick={() => {
                    edit(choice.input ? choice.text : '')
                    fail('')
                    select(choice)
                  }}
                >
                  {choice.label}
                </button>
              ))}
            </>
          )}
          {error && <p role="alert">{errorWords(error)}</p>}
        </div>
      )}
      {card.kind === 'order' && !paymentsAvailable() && <small>{uiText(noPayments)}</small>}
      {!writable && <small>{uiText('This conversation is read-only.')}</small>}
    </div>
  )
}
