import { uiText } from '../shared/localization'
import { offerAlternatives, type OfferOptions } from '../shared/taskActions'
import { conversationFrame } from '../threadViews'
import { composerMessage } from '../shared/backgroundText'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { shallow, useShallow } from 'zustand/shallow'
import { cardReviews, cardRevision, reviewScope, reviewThread, type ReviewThread } from '../cardReview'
import { useGatewayScope } from './sessionDirectory'
import { gatewayScope } from '../sessionReads'
import {
  ArrowUpRight,
  BadgeCheck,
  Bell,
  BriefcaseBusiness,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Copy,
  FileDiff,
  Film,
  Image,
  Lightbulb,
  Mail,
  Plane,
  ReceiptText,
  ShoppingBag,
  ShoppingBasket,
  type LucideIcon,
} from 'lucide-react'
import { GroceryOrder, type Quantities } from './GroceryOrder'
import { groceryOrder, quantityEntry } from '../shared/groceryOrder'
import { alertDestination, cardsFor, draftHeaders, cardId, money, priceNumber, productOptions, questionCallSources, reviewDetails, safeWeb, shoppingLink, values, word, words, type Card, type CardChoice } from '../shared/chatCards'
import { comparisonTerms, bookings, cardChoices, decisionState, expiresAt, extraDetails, orderLabels, productOrder, reviewWindow, selectedOptions, slackDraft } from '../shared/cardActions'
import { record, string, errorText } from '../shared/identity'
import { attachmentOf } from '../shared/messages'
import { isOpenClaw } from '../shared/availability'
import { bareChoice } from '../shared/questions'
import type { Message } from '../shared/types'
import { answerCard, get, navigate, pref, setDraft, shareText, showFile, toast, update, useHQ } from '../store'
import {ChangedFiles} from './ChangedFiles'
import {useSuggestions,refreshDeck} from '../suggestions'
import { refreshTaskReminders } from './TaskReminders'
import { Button, Select, copy, Spinner, useResource } from './ui'
import { InlineAttachment } from './InlineAttachment'
import { WebVideo } from './GeneratedVideo'
import { DismissQuestion, DismissedQuestion } from './QuestionDismissal'
import './resultCards.css'

const glyphs: Partial<Record<Card['kind'], LucideIcon>> = {
  draft: Mail,
  ask: CircleHelp,
  alert: Bell,
  proactive: Lightbulb,
  suggestionPreview: Lightbulb,
  task: BadgeCheck,
  offer: ClipboardList,
  goal: ClipboardList,
  shopping: ShoppingBag,
  order: ReceiptText,
  hotel: BriefcaseBusiness,
  flight: Plane,
  files: FileDiff,
  image: Image,
  video: Film,
}
function detailsText(c: Card) {
  return [c.overline, c.title, ...c.details, c.body, c.amount, c.note, c.link].filter(Boolean).join('\n')
}
function open(url: string) {
  if (safeWeb(url)) void window.hq.call('external', { url }).catch(toast)
}

function OfferPhotos({ card }: { card: Card }) {
  const [index, select] = useState(0)
  const swipe = useRef({ dx: 0, time: 0, moved: false })
  const photos = [
    ...new Set([card.data.image, ...words(card.data.images)].flatMap((raw) => shoppingLink(raw) || [])),
  ].slice(0, card.kind === 'hotel' ? 12 : 9)
  const photo = photos[index]
  if (!photo) return null
  const step = (offset: number) => select((i) => Math.max(0, Math.min(photos.length - 1, i + offset)))
  return (
    <div
      className="result-actions"
      role="group"
      data-keep-history={index !== 0 || undefined}
      aria-label={'Photos of ' + card.title}
      onWheel={(event) => {
        if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
        const gesture = swipe.current
        if (event.timeStamp - gesture.time > 180) {
          gesture.dx = 0
          gesture.moved = false
        }
        gesture.time = event.timeStamp
        gesture.dx += event.deltaX
        if (!gesture.moved && Math.abs(gesture.dx) >= 32) {
          gesture.moved = true
          step(Math.sign(gesture.dx))
        }
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        event.stopPropagation()
        step(event.key === 'ArrowRight' ? 1 : -1)
      }}
    >
      {photos.length > 1 && (
        <Button plain icon={ChevronLeft} label={uiText("Previous photo")} disabled={!index} onClick={() => step(-1)} />
      )}
      <button type="button" className="result-link" onClick={() => open(photo)}>
        View photo {photos.length > 1 && index + 1 + ' of ' + photos.length} · {new URL(photo).hostname}
        <ArrowUpRight size={14} />
      </button>
      {photos.length > 1 && (
        <Button
          plain
          icon={ChevronRight}
          label={uiText("Next photo")}
          disabled={index === photos.length - 1}
          onClick={() => step(1)}
        />
      )}
    </div>
  )
}

function StayMap({ card }: { card: Card }) {
  const d = card.data
  const lat = word(d, 'latitude', 'lat'),
    lon = word(d, 'longitude', 'lng', 'lon')
  const valid =
    [lat, lon].every((n) => /^-?\d+(\.\d+)?$/.test(n)) &&
    Math.abs(Number(lat)) <= 90 &&
    Math.abs(Number(lon)) <= 180 &&
    (Number(lat) !== 0 || Number(lon) !== 0)
  const url =
    shoppingLink(d.map_url ?? d.mapUrl) || (valid ? 'https://maps.apple.com/?ll=' + lat + ',' + lon : '')
  return url ? (
    <button type="button" className="result-link" onClick={() => open(url)}>
      View map · {new URL(url).hostname} <ArrowUpRight size={14} />
    </button>
  ) : null
}

function OrderLinks({ card, history }: { card: Card; history: Message[] }) {
  const catalog = history.flatMap((row) => cardsFor(row)).filter((c) => c.kind === 'shopping' && c.link)
  const rows = values(card.data.items).flatMap((item, index) => {
    const label = word(item, 'title')
    const options = productOptions(item.options)
    const candidates = catalog.filter((c) => {
      if (
        c.title.toLowerCase() !== label.toLowerCase() ||
        c.overline.toLowerCase() !== card.title.toLowerCase()
      )
        return false
      const listed = productOptions(c.data.options)
      return (
        listed &&
        options?.every((selected) =>
          listed.some(
            (option) =>
              option.name.toLowerCase() === selected.name.toLowerCase() &&
              option.values.includes(selected.value),
          ),
        )
      )
    })
    const url =
      item.url != null
        ? shoppingLink(item.url)
        : new Set(candidates.map((c) => c.link)).size === 1
          ? candidates[0]?.link
          : undefined
    const source = url ? candidates.findLast((c) => c.link === url) : undefined
    const sameVariant =
      source &&
      productOptions(source.data.options)?.every((option) =>
        options?.some((selected) => selected.name === option.name && selected.value === option.value),
      )
    const photo = shoppingLink(item.image) || (source && sameVariant && shoppingLink(source.data.image))
    if (!url && !photo) return []
    return [
      <div key={index}>
        <p>{card.details[index]}</p>
        {source && (
          <small>
            {[...source.details, source.note, ...extraDetails(source)].filter(Boolean).join(' · ')}
          </small>
        )}
        {url && (
          <button type="button" className="result-link" onClick={() => open(url)}>
            {label} · {new URL(url).hostname}
            <ArrowUpRight size={14} />
          </button>
        )}
        {photo && (
          <button type="button" className="result-link" onClick={() => open(photo)}>
            View photo · {new URL(photo).hostname}
            <ArrowUpRight size={14} />
          </button>
        )}
      </div>,
    ]
  })
  return rows.length ? (
    <details className="result-more">
      <summary>
        <ChevronDown size={14} />
        Item details ({rows.length})
      </summary>
      {rows}
    </details>
  ) : null
}

function offerButtons(card: Card) {
  const a = card.data
  const comparison = ['shopping', 'flight', 'hotel', 'order'].includes(card.kind)
  return values(a.offers)
    .filter(o => comparison ? shoppingLink(o.url) : safeWeb(o.url))
    .slice(0, 12)
    .map((o, i) => {
      const offer = { ...a, currency: o.currency || a.currency }
      const was = money(comparison ? offer : a, o.was)
      const label = [
        word(o, 'store') || new URL(string(o.url)).hostname,
        money(offer, o.price),
        was && (!comparison || o.price == null || (priceNumber(o.was) ?? 0) > (priceNumber(o.price) ?? 0)) && 'Was ' + was,
        word(o, 'stock'), word(o, 'delivery'),
      ].filter(Boolean).join(' · ')
      return <button type="button" className="result-link" key={i} onClick={() => open(string(o.url))}>
        {label} <ArrowUpRight size={14} />
      </button>
    })
}

function CardDetail({ card }: { card: Card }) {
  const a = card.data
  const comments = Array.isArray(a.thread) ? a.thread.slice(-30) : []
  const extra = extraDetails(card)
  const offers = offerButtons(card)
  const terms=comparisonTerms(card)
  const lines = ['flight','shopping','hotel'].includes(card.kind)?[]:[...values(a.specs), ...values(a.segments), ...values(a.options)].slice(0, 28)
  const media = (card.kind === 'shopping' || card.kind === 'hotel') &&
    (a.image || words(a.images).length || (card.kind === 'hotel' && (a.map_url || a.mapUrl || a.latitude != null || a.lat != null)))
  if (!terms.length && !comments.length && !lines.length && !offers.length && !extra.length && !media) return null
  return (
    <details className="result-more">
      <summary>
        <ChevronDown size={14} />
        {comments.length ? 'Show conversation (' + comments.length + ')' : 'More details'}
      </summary>
      {(card.kind === 'shopping' || card.kind === 'hotel') && <OfferPhotos card={card} />}
      {card.kind === 'hotel' && <StayMap card={card} />}
      {comments.map((o, i) => {
        const m = record(o)
        return (
          <div key={i}>
            <small>
              {[word(m, 'from', 'author', 'sender', 'name'), word(m, 'time', 'when', 'sent', 'date')]
                .filter(Boolean)
                .join(' · ')}
            </small>
            <p>{word(m, 'text', 'body', 'message', 'content') || string(o)}</p>
          </div>
        )
      })}
      {lines.map((o, i) => (
        <p key={i}>
          {[
            word(o, 'label', 'name', 'airline'),
            word(o, 'value', 'flight_number'),
            word(o, 'origin', 'from'),
            word(o, 'destination', 'to'),
            word(o, 'duration'),
            word(o, 'layover'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      ))}
      {terms.map((line,i)=><p key={"term"+i}>{line}</p>)}
      {extra.map((line, i) => (
        <p key={i}>{line}</p>
      ))}
      {offers}
    </details>
  )
}

function GoalResult(props: Context) {
  const { card, thread: t } = props
  const available = useHQ(s => !isOpenClaw(s.host) && s.status === 'online')
  const canRead = available && !t.cachedAt && !t.loading && !t.error && !t.archived && !card.readOnly && !!t.sid
  const lookup = useResource(async () => {
    if (!canRead) return
    const list = await window.hq.call('tasks', { profile: 'default' })
    const offers = list.offers?.filter(o => o.id === card.data.id)
    const item = offers?.length === 1 ? offers[0] : undefined
    if (!item || list.enabled === false || item.held || item.kind === 'list' || item.kind !== card.data.kind ||
        item.bot !== t.profile || item.session !== t.sid) return
    return {
      ...card,
      title: item.title || list.goals?.find(g => g.id === item.goal)?.title || card.title,
      body: item.why,
      note: item.summary,
      details: [...item.tasks, ...item.milestones],
      data: { ...item, reviewed: item },
    }
  }, [canRead, t.profile, t.sid, card.data.id, card.data.kind])
  if (lookup.value && canRead) return <Result {...props} card={lookup.value} />
  const note = lookup.loading ? 'Checking Tasks…' : lookup.error ? 'Couldn’t load this proposal.' :
    'Review this proposal in Tasks on the gateway that owns it.'
  return <>
    <Result {...props} card={{ ...card, readOnly: true, note }} />
    {lookup.error && <button className="secondary" onClick={lookup.reload}>{uiText("Retry")}</button>}
  </>
}

function TaskActions({ card, chatKey, thread: t }: Context) {
  const claw = useHQ((s) => isOpenClaw(s.host))
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [state, setState] = useState('')
  const [rev, revision] = useState(card.data.rev)
  const data = card.data
  // The initial render can still be resolving a goals_offer handle.
  // Use the displayed terms until the user accepts, then bind Undo to
  // the accepted version returned by Tasks.
  const acceptedOffer = useRef<unknown>(undefined)
  const [movePending, setMovePending] = useState(data.move_state === 'new')
  const accepted = state === 'Accepted' || state === 'Tasks moved' || state === 'Tasks kept' ||
    (!state && data.state === 'accepted')
  const id = word(data, 'id')
  const task = card.kind === 'task'
  const readOnly=useHQ(s=>s.host?.readOnly)
  const online=useHQ(s=>s.status==='online')
  const disabled = !!card.readOnly || !online || readOnly || busy || !!t.readonly || !!t.archived || !!t.error || !!t.cachedAt || t.loading || t.submitting
  if (claw) return <small>{uiText("Review this item on the gateway that owns Tasks.")}</small>
  async function act(action: 'accept' | 'decline' | 'undo' | 'done' | 'keep' | 'open' | 'move' | 'leave', options: OfferOptions = {}) {
    if (disabled || !currentFrame(chatKey, t)) return
    wait(true)
    fail('')
    try {
      const profile = 'default'
      const current = await window.hq.call('tasks', { profile })
      const now=get()
      const owner=now.threads[chatKey]
      if (gatewayScope(now.host, now.gatewayTabs?.id) !== t.owner || !owner || owner.sid!==t.sid || owner.profile!==t.profile || owner.readonly || owner.archived ||
        owner.cachedAt || owner.loading || owner.error || owner.submitting || now.host?.readOnly || now.status!=='online' ||
        (now.key!==chatKey&&now.reply?.key!==chatKey))
        throw Error('Return to the original conversation.')
      if (task) {
        const item = current.tasks.find((x) => x.id === id)
        if (
          !item ||
          item.rev !== rev ||
          item.title !== card.title ||
          item.who === 'bot' ||
          (action === 'open' ? item.status !== 'done' :
            (action!=='done' && action!=='keep') || item.status==='done' || !item.offer || item.offer.kept ||
            item.offer.by!==t.profile || item.offer.text !== card.body) ||
          (item.bot && item.bot !== t.profile) ||
          (item.chat && (item.chat.profile !== t.profile || item.chat.session_id !== t.sid))
        )
          throw Error('The task changed. Review it in Tasks.')
        const result = await window.hq.call('taskUpdate', {
          profile, timezone: now.prefs.timezone,
          id,
          rev: item.rev,
          fields: action==='keep'?{keep_open:true}:{ status: action === 'done' ? 'done' : 'open' },
        })
        const repeated = action === 'done' && item.repeat && item.repeat === result.repeat &&
          result.status === 'open' && !!result.due && result.due !== item.due
        if (result.id !== id || result.rev<=item.rev || (action==='keep'?
          (!result.offer?.kept||result.status!==item.status):!repeated && result.status !== (action === 'done' ? 'done' : 'open')))
          throw Error('Check the current task status before trying again.')
        revision(result.rev)
        setState(repeated ? 'Completed. The next occurrence is open in Tasks.' : result.status === 'done' ? 'Done' : 'Kept open')
      } else {
        const matches = current.offers?.filter((x) => x.id === id)
        const offer = matches?.length === 1 ? matches[0] : undefined
        const moving = action === 'move' || action === 'leave'
        const existing = values(data.move).map(t => ({id: word(t,'id'), title: word(t,'title')}))
        if (offer && offer.kind !== 'list' && current.settings?.goals === false)
          throw Error('Enable Goals in Task settings first.')
        if (
          !offer || offer.held || current.enabled === false ||
          (data.reviewed ? JSON.stringify(offer) !== JSON.stringify(acceptedOffer.current ?? data.reviewed) : offer.title !== card.title) ||
          (offer.bot && offer.bot !== t.profile) ||
          (offer.session && offer.session !== t.sid) ||
          ((offer.kind==='list') !== (card.kind==='offer')) ||
          (offer.why||'') !== (card.body||'') ||
          (data.session_id && data.session_id !== t.sid) ||
          offer.state !== (action === 'undo' || moving ? 'accepted' : 'new') ||
          (moving && (!offer.move || !existing.length || existing.some(t => !t.id || !t.title))) ||
          JSON.stringify(offer.existing ?? []) !== JSON.stringify(existing) ||
          JSON.stringify([...offer.tasks, ...offer.milestones]) !== JSON.stringify(card.details)
        )
          throw Error('The proposal changed. Review it in Tasks.')
        if (action === 'done' || action === 'open' || action==='keep') return
        const after=await window.hq.call('taskChange', { profile, change: { kind: 'offer', id, action, ...options } })
        const saved=after.offers?.find(o=>o.id===id)
        if (options.plan === false && offer.kind === 'plan' && !saved) {
          setState('Kept goal without plan')
          refreshTaskReminders()
          return
        }
        if(action==='accept' || moving ? saved?.state!=='accepted' || (moving && saved.move) : !!saved)
          throw Error('Review the proposal in Tasks before trying again.')
        if (saved && data.reviewed) acceptedOffer.current = saved
        setMovePending(!!saved?.move)
        setState(action === 'move' ? 'Tasks moved' : action === 'leave' ? 'Tasks kept' :
          action === 'accept' ? 'Accepted' : action === 'decline' ? 'Declined' : 'Undone')
      }
      refreshTaskReminders()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      {state && <p role="status">{state}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="result-actions" data-keep-history={!!(busy || state || error) || undefined}>
        {task ? (
          <>
            {data.closure === true && !state && (
              <>
                <button disabled={disabled} className="primary" onClick={() => void act('done')}>
                  Mark done
                </button>
                <button disabled={disabled} className="secondary" onClick={() => void act('keep')}>
                  Keep open
                </button>
              </>
            )}
            {(state === 'Done' || (!state && data.undo === true)) && (
              <button disabled={disabled} className="secondary" onClick={() => void act('open')}>
                Undo completion
              </button>
            )}
          </>
        ) : (
          <>
            {!state && data.state === 'new' && (
              <>
                <button className="primary" disabled={disabled} onClick={() => void act('accept')}>
                  {uiText("Accept proposal")}
                </button>
                {offerAlternatives(card.kind === 'offer' ? 'list' : word(data, 'kind'), !!card.details?.length)
                  .map(([label, options]) => <button key={label} className="secondary" disabled={disabled}
                    onClick={() => void act('accept', options)}>{label}</button>)}
                <button disabled={disabled} className="secondary" onClick={() => void act('decline')}>
                  {uiText("Decline")}
                </button>
              </>
            )}
            {accepted && movePending && <>
              <button disabled={disabled} className="secondary" onClick={() => void act('move')}>{uiText("Move existing tasks")}</button>
              <button disabled={disabled} className="secondary" onClick={() => void act('leave')}>{uiText("Leave in place")}</button>
            </>}
            {accepted && (
              <button disabled={disabled} className="secondary" onClick={() => void act('undo')}>
                Undo acceptance
              </button>
            )}
          </>
        )}
        <button className="secondary" onClick={() => navigate('tasks', t.profile, task ? id : undefined)}>
          {uiText("Open Tasks")}
        </button>
      </div>
    </>
  )
}

// Capture the full frame again at the start of an asynchronous trust check.
function currentFrame(key: string, thread: ReviewThread) {
  const state = get()
  const frame = conversationFrame(state.threads[key])
  const owner = gatewayScope(state.host, state.gatewayTabs?.id)
  return frame && shallow(reviewThread(frame, owner), thread) ? frame : undefined
}

type Context = {
  thread: ReviewThread
  queued: string[]
  latest: Message[]
  chatKey: string
  source: Message
  card: Card
  token: string
  previous?: Card
  previousId?: string
  ids?: string[]
}

// The interoperable order ID excludes both options and the approval URL.
// A receipt can be synced, but only the window that reviewed this exact
// offer can resume its handoff. Store a digest, never the URL or account.
async function handoffKey({ chatKey, source, card, token }: Pick<Context, 'chatKey' | 'source' | 'card' | 'token'>) {
  const { host, threads } = get()
  const thread = threads[chatKey]
  const identity = [
    host?.account,
    host?.gatewayName,
    thread.profile,
    thread.sid,
    thread.generation,
    source.callId || source.id,
    token,
    reviewDetails(card),
  ]
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(identity)))
  return (
    'hq.order.review.' + Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
  )
}

type CartChange = { changes: Quantities; reset: () => void; allow: (value: boolean) => void }

// A virtualized row may unmount while Bot Info is open. Retain only local text,
// never a file path or a decision, and only for the exact reviewed revision.
const shareEdits = new Map<string, string>()
function ChoiceControls({ chatKey, source, card, token, previous, previousId, ids, thread, latest, queued, cart }: Context & { cart?: CartChange }) {
  const [selected, select] = useState<CardChoice>()
  const [entry, edit] = useState('')
  const questions=card.kind==='clarify'?words(card.data.questions):[]
  const [answers,enter]=useState<string[]>([])
  const multiple=questions.length>1
  const [error, fail] = useState('')
  const [sending, wait] = useState(false)
  const opening = useRef(false)
  const deciding = useRef(false)
  const [opened, setOpened] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const online = useHQ((s) => s.status === 'online')
  const group = useRef<HTMLDivElement>(null)
  const returnTo = useRef<HTMLButtonElement | null>(null)
  const choices = cardChoices(card, previous)
  const slack = slackDraft(card)
  const editKey = slack ? reviewScope(thread.owner, chatKey, thread, source) + cardRevision(card) : ''
  const [sharing, reviewShare] = useState(false)
  const [shareBody, editShare] = useState(() => shareEdits.get(editKey) ?? card.body ?? '')
  function keepShare() {
    shareEdits.delete(editKey)
    if (shareBody.trim() && shareBody !== card.body) shareEdits.set(editKey, shareBody)
    else editShare(card.body ?? '')
    if (shareEdits.size > 100) shareEdits.delete(shareEdits.keys().next().value!)
    reviewShare(false)
  }
  const mac = useHQ(s => s.host?.platform === 'darwin')
  const expires = expiresAt(card)
  const reviews = cardReviews(thread.rows)
  const order = productOrder(card, reviews.orderRows)
  const quote = order && cardsFor(order)[0]
  // A synced cancellation belongs to its own order, even on a gateway
  // which omitted the optional order ID from the tool response.
  const [verified, setVerified] = useState<{ quote: Card; id: string }>()
  useEffect(() => {
    if (!quote) return
    let active = true
    void cardId(quote).then(id => {
      if (active) setVerified({ quote, id })
    }).catch(() => {})
    return () => { active = false }
  }, [quote])
  const orderId = quote && (verified?.quote === quote ? verified.id : '')
  const nextExpiry = quote && expiresAt(quote) > Date.now() ? Math.min(expires, expiresAt(quote)) : expires
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!Number.isFinite(nextExpiry) || nextExpiry <= Date.now()) return
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      const left = nextExpiry - Date.now()
      if (left <= 0) refresh((n) => n + 1)
      else timer = setTimeout(schedule, Math.min(left, 2147483647))
    }
    schedule()
    return () => clearTimeout(timer)
  }, [nextExpiry])
  const at = reviews.positions.get(source) ?? -1
  const status = decisionState(
    card,
    token,
    latest,
    queued,
    Date.now(),
    { orderId, ids, rows: reviews.orderRows },
  )
  const readOnly=useHQ(s=>s.host?.readOnly)
  const disabled =
    readOnly || !token || at < 0 ||
    !online ||
    !thread.sid ||
    !!thread.readonly ||
    !!thread.archived ||
    !!thread.loading ||
    !!thread.cachedAt ||
    !!thread.error ||
    !!thread.submitting ||
    sending || dismissing ||
    !!thread.prompts ||
    !!thread.held
  useEffect(() => {
    // A revoked or settled review must not reopen if its receipt disappears.
    if (status && selected) select(undefined)
  }, [status, selected])
  useEffect(() => {
    if (selected) group.current?.querySelector<HTMLElement>('textarea,button')?.focus({ preventScroll: true })
  }, [selected])
  useEffect(() => {
    if (!selected || !['shopping', 'order', 'flight', 'hotel'].includes(card.kind)) return
    const review = group.current
    const pane = review?.closest('.transcript')
    if (!review || !pane) return
    const frame = requestAnimationFrame(() => {
      if (!review.contains(document.activeElement)) return
      const box = review.getBoundingClientRect()
      const viewport = pane.getBoundingClientRect()
      // Keep the decision clear of the floating scroll button and the
      // header fade. Keep the rest of the transcript still when it fits.
      const bottom = box.bottom - (viewport.bottom - 54)
      const top = box.top - (viewport.top + 76)
      const offset = Math.max(bottom, Math.min(top, 0))
      if (offset) pane.scrollBy({ top: offset, behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [selected, card.kind])
  const needsIdle = !!thread.running || thread.queued.length > 0
  const allowCart = cart?.allow
  const editable = !!allowCart && !disabled && !needsIdle && !status && !selected && choices.some((c) => c.action === 'pay')
  useEffect(() => {
    allowCart?.(editable)
  }, [allowCart, editable])
  const cartEntry = quantityEntry(cart?.changes || {})
  const changedCart = cartEntry ? choices.find((c) => c.action === 'cancel') : undefined
  if (card.kind === 'order' && (card.orderUnavailable || (choices.length && status === 'Expired'))) {
    if (status && status !== 'Expired' && status !== 'Earlier request')
      return <small className="result-receipt">{status}</small>
    const { pay, cancel } = orderLabels(card)
    return <>
      <small className="result-receipt">
        {card.orderUnavailable
          ? 'Order status unavailable. Check the order before trying again.'
          : 'Expired · Request a new total'}
      </small>
      <div className="result-actions">
        {!card.totalMismatch && <button type="button" className="secondary" disabled>{pay}</button>}
        <button type="button" className="secondary" disabled>{cancel}</button>
      </div>
    </>
  }
  if (!choices.length) return card.kind === 'order' ? <small className="result-receipt">
    {card.orderClosed ? 'Check the existing order before trying again.' :
      'This order is no longer available. Request a new total.'}
  </small> : null
  const options = card.kind === 'shopping' ? selectedOptions(card, entry) : []
  const blocked = needsIdle && (card.kind === 'order' || selected?.action === 'book')
  if (status && status !== 'Earlier request')
    return (
      <small className="result-receipt" data-keep-history={!!(sending || error || opened) || undefined}>
        <BadgeCheck size={14} />
        {status}
        {card.approval && status==='Sent to '+card.approval.service+' for approval' && expires>Date.now() &&
          !thread.queued.length &&
          latest.filter(row => row.role === 'user' && row.decision?.id === token && row.delivery !== 'failed').length === 1 &&
          !reviewWindow(card,latest).replaced && <button type="button" className="result-link" disabled={disabled}
            onClick={async event=>{
              const frame = currentFrame(chatKey, thread)
              if(!thread.sid || disabled || opening.current || event.detail > 1 || !frame)return
              opening.current = true
              wait(true)
              fail('')
              try {
                const key = await handoffKey({ chatKey, source, card, token })
                const state = get()
                if (currentFrame(chatKey, thread) !== frame || (state.key !== chatKey && state.reply?.key !== chatKey) ||
                    !(Number(sessionStorage.getItem(key)) > Date.now())) {
                  fail('This window can’t verify the original approval. Check the service before requesting a new total.')
                  return
                }
                await window.hq.call('orderCheckout',{profile:thread.profile,sid:thread.sid,generation:thread.generation,
                  source:source.callId?'call:'+source.callId:source.id,token,review:reviewDetails(card)})
                setOpened(true)
              } catch(e) {
                fail(/changed|latest order/.test(errorText(e)) ? 'The order changed. Review the latest total.' :
                  'Could not open the approval page. Check the service before trying again.')
              } finally { opening.current = false; wait(false) }
            }}>Continue at {card.approval.target}</button>}
        {opened && <span role="status">{uiText("Check the service for the outcome. Opening the page does not confirm payment.")}</span>}
        {error && <span role="alert">{error}</span>}
      </small>
    )
  function back() {
    select(undefined)
    fail('')
    const label = returnTo.current?.textContent
    requestAnimationFrame(() => {
      if (document.activeElement === document.body)
        Array.from(group.current?.querySelectorAll('button') || [])
          .find((b) => b.textContent === label)
          ?.focus({ preventScroll: true })
    })
  }
  // Changed quantities release this order without paying. Never send them
  // with Pay: the reviewed total no longer describes the cart.
  async function answer(choice = selected, value = multiple ? JSON.stringify(answers) : entry) {
    const frame = currentFrame(chatKey, thread)
    if (!choice || disabled || (needsIdle && card.kind === 'order') || blocked || status || !frame) return
    if (choice.action === 'pay' && cartEntry) return
    if (['order', 'shopping', 'flight', 'hotel'].includes(card.kind)) {
      if (deciding.current) return
      deciding.current = true
    }
    wait(true)
    fail('')
    try {
      const approval = card.approval && choice.action === 'pay'
        ? await handoffKey({ chatKey, source, card, token }) : undefined
      if (approval && currentFrame(chatKey, thread) !== frame)
        throw Error('The order changed. Review the latest total.')
      await answerCard(chatKey, source, card, token, choice, value, previousId)
      if (approval) sessionStorage.setItem(approval, String(expires))
      if(card.kind==='proactive')void refreshDeck(thread.profile,true)
      select(undefined)
    } catch (e) {
      fail(errorText(e))
    } finally {
      deciding.current = false
      wait(false)
    }
  }
  async function dismiss() {
    const { profile, sid } = thread
    if (!sid || disabled || !currentFrame(chatKey, thread) || at < 0) return
    const stack = group.current?.closest('.result-stack')
    setDismissing(true)
    fail('')
    try {
      await window.hq.call('dismissQuestionCard', {
        profile, sid, review: reviewDetails(card),
        source: source.id.startsWith('row:') ? source.id : questionCallSources(thread.rows).get(source) ?? source.id,
      })
      update(chatKey, old => old.profile !== profile || old.sid !== sid ? old : ({
        ...old, rows: old.rows.map(row => row === source ? { ...row, questionDismissed: true } : row),
      }))
      requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          stack?.querySelector<HTMLElement>('.chat-update > summary')?.focus({ preventScroll: true })
      })
    } catch (e) {
      fail(errorText(e))
    } finally {
      setDismissing(false)
    }
  }
  const dismissButton = (card.kind === 'ask' || card.kind === 'clarify') && (
    <DismissQuestion disabled={disabled} onDismiss={() => void dismiss()} />
  )
  const recipient = card.kind === 'draft' ? card.data : record(card.data.reply_to)
  function offeredChoices(index: number) {
    const offered = card.data.offered
    const labels = words(Array.isArray(offered) ? offered[index] : undefined)
    if (!labels.length) return null
    return <div className="result-actions" role="group" aria-label={questions[index]}>
      {labels.map((label,i) => <button key={i} type="button" className="secondary" disabled={sending}
        onClick={() => multiple
          ? enter(old => questions.map((_,j) => index === j ? bareChoice(label) : old[j] || ''))
          : edit(bareChoice(label))}>{label}</button>)}
    </div>
  }
  const controls = (
    <div
      ref={group}
      className="result-choice"
      data-keep-history={!!(entry || sharing || answers.length || error || sending || dismissing) || undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && sharing) {
          e.preventDefault()
          e.stopPropagation()
          keepShare()
          return
        }
        if (e.key === 'Escape' && selected && !sending) {
          e.preventDefault()
          e.stopPropagation()
          back()
        }
      }}
    >
      {slack && !selected && <>
        {!sharing && shareBody !== card.body && <div>
          <small>Edited for sharing</small>
          <p>{shareBody}</p>
        </div>}
        {slack.file && <strong>File to choose · {slack.file}</strong>}
        {slack.note && <small>{slack.note}</small>}
      </>}
      {slack && sharing ? (
        <form onSubmit={e => e.preventDefault()}>
          <label>Message
            <textarea autoFocus rows={4} maxLength={20000} className="field" value={shareBody}
              onChange={event => editShare(event.target.value)} />
          </label>
          <small>{slack.file && !mac ? 'Attach the file in Slack after copying the message.' :
            'Check the destination in Slack before sending.'}</small>
          <div className="result-actions">
            <button type="button" className="secondary" onClick={keepShare}>Keep draft</button>
            <button type="button" className="primary" disabled={!shareBody.trim()} onClick={() => {
              if (mac && slack.file) void window.hq.call('shareText', { text: shareBody, chooseFile: true }).catch(toast)
              else if (!mac && slack.file) void navigator.clipboard.writeText(shareBody).then(() => toast('Copied to clipboard')).catch(toast)
              else void shareText(shareBody).catch(toast)
            }}>{slack.file ? mac ? 'Choose file and share…' : 'Copy message' : 'Share…'}</button>
          </div>
        </form>
      ) : selected ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void answer()
          }}
        >
          <strong>{selected.label}</strong>
          {cart ? <p>{[card.title, card.amount, word(card.data, 'pickup'), word(card.data, 'pay_with', 'payWith')].filter(Boolean).join(' · ')}</p>
            : ['shopping','flight','hotel','order'].includes(card.kind)&&<p>{[card.overline,card.title,card.amount,...card.details,...comparisonTerms(card,entry),...extraDetails(card),card.note,card.link].filter(Boolean).join(' · ')}</p>}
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
          {multiple ? questions.map((q,i)=><Fragment key={i}>
            <label>{q}<textarea rows={2} className="field" disabled={sending} value={answers[i]??''} onChange={e=>{const value=e.target.value;enter(old=>questions.map((_,idx)=>idx===i?value:old[idx]||''))}}/></label>
            {offeredChoices(i)}
          </Fragment>) : selected.input ? (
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
            {card.kind === 'clarify' && offeredChoices(0)}
            </>
          ) : (
            <p>{selected.text}</p>
          )}
          {error && <p role="alert">{error}</p>}
          {blocked && <small>{uiText("Wait for the current reply and queued messages before confirming.")}</small>}
          <div className="result-actions">
            <button type="button" disabled={sending || dismissing} className="secondary" onClick={back}>
              {uiText("Back")}
            </button>
            {dismissButton}
            <button
              type="submit"
              disabled={disabled || blocked || (multiple ? questions.some((_,i)=>!answers[i]?.trim()) : !!selected.input && !entry.trim())}
              className="primary"
            >
              {sending ? uiText("Sending…") : selected.confirm}
            </button>
          </div>
        </form>
      ) : (
        <div className="result-actions">
          {options.map((option, i) => option.values.length > 1 && (
            <div key={option.name}>
              <span>{option.name} </span>
              <Select label={option.name} options={option.values} value={option.value} disabled={disabled}
                change={value => edit(JSON.stringify(options.map((o, j) => i === j ? value : o.value)))} />
            </div>
          ))}
          {changedCart && <>
            <button type="button" className="secondary" disabled={sending} onClick={cart?.reset}>{uiText("Undo changes")}</button>
            <button type="button" className="primary" disabled={disabled || needsIdle} onClick={() => void answer(changedCart, cartEntry)}>
              {sending ? uiText("Sending…") : uiText("Update cart")}
            </button>
          </>}
          {!changedCart && slack && <button type="button" className="secondary" onClick={() => reviewShare(true)}>
            {slack.shareOnly ? 'Edit and share…' : 'Share…'}
          </button>}
          {!changedCart && choices.map((c) => (
            <button
              key={c.action}
              disabled={disabled}
              className={cart && c.action === 'pay' ? 'primary' : 'secondary'}
              onClick={(e) => {
                returnTo.current = e.currentTarget
                if (card.kind !== 'shopping') edit(c.input ? c.text : '')
                select(c)
              }}
            >
              {c.label}
            </button>
          ))}
          {dismissButton}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
      {!online ? (
        <small>{uiText("Reconnect to answer.")}</small>
      ) : readOnly || thread.readonly || thread.archived ? (
        <small>{uiText("This conversation is read-only.")}</small>
      ) : null}
    </div>
  )
  return status === 'Earlier request' ? (
    <details className="result-more">
      <summary>{uiText("Earlier request")}</summary>
      <small>{uiText("Ask the Bot to confirm this is still current.")}</small>
    </details>
  ) : (
    controls
  )
}

function Result(props: Context) {
  const { card, chatKey, source, token, thread: t } = props
  const claw = useHQ(s => isOpenClaw(s.host))
  const hidden = useHQ((s) => s.prefs.hiddenSuggestions)
  const grocery = groceryOrder(card)
  const [changes, setChanges] = useState<Quantities>({})
  const [editable, setEditable] = useState(false)
  const Icon = grocery ? ShoppingBasket : glyphs[card.kind] || ClipboardList
  const hiddenKey = JSON.stringify([t.profile, t.sid, token])
  const deck=useSuggestions(card.kind==='proactive' && !claw && !card.readOnly ? t.profile:'')
  const status=deck.snapshot?.states[token]
  const legacy=hidden.includes(hiddenKey)
  if (source.questionDismissed) {
    // A real answer from another device takes precedence over local display state.
    const { later } = reviewWindow(card, props.latest)
    if (!later.some(row => row.decision?.id === token && row.delivery !== 'failed')) return (
      <DismissedQuestion detail={[card.title, ...card.details, card.body, card.note].filter(Boolean).join('\n')} />
    )
  }
  if (card.kind === 'proactive' && (legacy||status==='hidden')){
    const undo=legacy||deck.undo?.id===token&&deck.snapshot?.canUndo
    return (
      <div className="hidden-suggestion">
        <small>{uiText("Suggestion hidden")}</small>
        {undo&&!deck.readOnly&&<button className="secondary" onClick={() => legacy?pref({hiddenSuggestions:hidden.filter(key=>key!==hiddenKey)}):void deck.choose(token,'undo')}>
          {uiText("Undo")}
        </button>}
      </div>
    )
  }
  const settled=status==='expired'||status==='started'
  const img = card.image?.source && !card.link ? attachmentOf(card.image.source) : undefined
  const made = card.image ?? card.video
  const clip = card.video?.source && !card.link ? attachmentOf(card.video.source) : undefined
  if (made?.pending) return (
    <article className={'result-card ' + card.kind} aria-label={card.overline}>
      <header><Icon size={16} /><span className="result-overline" role="status">{card.overline}</span></header>
      <div className="image-pending" style={{ aspectRatio: made.aspect }}><Spinner size={22} /></div>
    </article>
  )
  return (
    <article className={'result-card ' + card.kind} aria-label={card.overline}>
      <header>
        <Icon size={16} />
        <span className="result-overline">{card.overline}{grocery && ` · ${grocery.count} ${grocery.count === 1 ? 'item' : 'items'}`}</span>
        <Button
          plain
          icon={Copy}
          size={14}
          label={uiText("Copy result")}
          onClick={() => void copy(detailsText(card))}
        />
      </header>
      <div className="result-text">
        <h3>{card.title}</h3>
        {grocery ? <GroceryOrder card={card} grocery={grocery} changes={changes} change={setChanges} editable={editable} />
          : card.details.length > 0 && (
          <ul>
            {card.details.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        )}
        {card.amount && !grocery && <strong className="result-price">{card.amount}</strong>}
        {card.body && <p>{card.body}</p>}
        {card.note && !grocery && <small>{card.note}</small>}
      </div>
      <CardDetail card={card} />
      {card.kind==='order' && <OrderLinks card={card} history={cardReviews(t.rows).catalogBefore(source)}/>}
      {card.kind==='proactive'&&deck.error&&<small>{deck.error} <button className="link" onClick={()=>void refreshDeck(t.profile,true)}>{uiText("Refresh")}</button></small>}
      {card.link && (
        <button className="result-link" onClick={() => open(card.link!)}>
          {uiText("Open")} {new URL(card.link).hostname} <ArrowUpRight size={14} />
        </button>
      )}
      {img && (
        <InlineAttachment key={chatKey} file={img} chatKey={chatKey}>
          <button className="secondary" onClick={() => showFile(img,undefined,chatKey)}>{uiText("Open image")}</button>
        </InlineAttachment>
      )}
      {card.video && card.link && <WebVideo key={card.link} url={card.link} title={card.title} />}
      {clip && (
        <InlineAttachment key={'video:' + chatKey} file={clip} chatKey={chatKey}>
          <button className="secondary" onClick={() => showFile(clip,undefined,chatKey)}>{uiText("Open video")}</button>
        </InlineAttachment>
      )}
      {!claw && ['task', 'offer', 'goal'].includes(card.kind) && <TaskActions {...props} />}
      {!claw && (settled?<small className="result-receipt">{status==='expired'?'Expired':'Started'}</small>:<ChoiceControls {...props} cart={grocery && { changes, reset: () => setChanges({}), allow: setEditable }} />)}
      {!claw && card.kind === 'proactive' && !card.readOnly && !settled && (
        <button className="result-link" disabled={!token||deck.readOnly} onClick={() => void deck.choose(token,'hide')}>
          Hide suggestion
        </button>
      )}
    </article>
  )
}

export function ResultCards({ chatKey, source, cards }: CardStack) {
  if(cards.length&&cards.every(c=>c.kind==='files'))return <ChangedFiles cards={cards} chatKey={chatKey} source={source}/>
  return <ActionCards cards={cards} chatKey={chatKey} source={source}/>
}
type CardStack = { chatKey: string; source: Message; cards: Card[] }
function ActionCards(props: CardStack) {
  const owner = useGatewayScope()
  const thread = useHQ(useShallow(s => {
    const frame = conversationFrame(s.threads[props.chatKey])
    return frame && reviewThread(frame, owner)
  }))
  return thread ? <ReviewCards {...props} thread={thread} /> : null
}
function ReviewCards({ chatKey, source, cards, thread }: CardStack & { thread: ReviewThread }) {
  const scope = reviewScope(thread.owner, chatKey, thread, source)
  const revisions = cards.map(cardRevision)
  const signature = JSON.stringify([scope, revisions])
  const [tokens, setTokens] = useState<{ signature: string; ids: string[] }>()
  const ids = tokens?.signature === signature ? tokens.ids : []
  useEffect(() => {
    let active = true
    Promise.all(cards.map(cardId))
      .then((ids) => {
        if (active) setTokens({ signature, ids })
      })
      .catch(() => {
        if (active) toast('Reopen this result to verify it before answering.')
      })
    return () => {
      active = false
    }
  }, [signature])
  const reviews = cardReviews(thread.rows)
  const later = useMemo(() => cards.map(card => reviews.later(source, card, ids)), [reviews, source, signature, ids])
  const queued = useMemo(() => thread.queued.filter(composerMessage).map(q => q.text), [thread.queued])
  const previousId = bookings(cards, ids, later[0] ?? [], queued).at(-1)
  const previous = previousId ? cards[ids.indexOf(previousId)] : undefined
  const comparison = ['shopping', 'flight', 'hotel'].includes(cards[0]?.kind)
  const duplicated = comparison && ids.length > new Set(ids).size
  const followUps = source.questionDismissed || reviews.lastUser > (reviews.positions.get(source) ?? -1) ||
    (comparison && queued.length) ? [] : words(cards[0]?.data.followUps).slice(0, 3)
  return (
    <div className="result-stack" data-mid={source.id}>
      {duplicated && <small>{uiText("Some offers share the same identifier. Ask for separate listings before selecting them.")}</small>}
      {cards.length>1&&comparison&&cards.every(c=>c.kind===cards[0].kind)&&
       <details className="result-card result-more">
        <summary><ChevronDown size={14}/>{uiText("Compare")} {cards.length} {cards[0].kind==='shopping'?'products':cards[0].kind==='flight'?'flights':'stays'}</summary>
        {cards.map((c,index)=><div key={index}>
          <strong>{[c.title,c.overline,c.amount].filter(Boolean).join(' · ')}</strong>
          {[...c.details,...comparisonTerms(c),...extraDetails(c)].map((line,i)=><p key={i}>{line}</p>)}
          {offerButtons(c)}
          {c.link&&<button className="result-link" onClick={()=>open(c.link!)}>View at {new URL(c.link).hostname}<ArrowUpRight size={14}/></button>}
        </div>)}
       </details>}
      {cards.map((card, i) => (
        <Fragment key={JSON.stringify([scope, i, revisions[i], previousId, card.kind === 'order' ? thread.generation : undefined])}>
          {card.before && <p className="step-note">{card.before}</p>}
          {card.kind === 'goal' && card.data.lookup === true ?
            <GoalResult {...{chatKey, source, card, thread, queued, latest: later[i], token: ''}} /> :
            <Result {...{ chatKey, source, card, thread, queued, latest: later[i], token: comparison && ids.indexOf(ids[i]) !== ids.lastIndexOf(ids[i])
              ? '' : ids[i] || '', previous, previousId, ids }}/>}
          {card.after && <p className="step-note">{card.after}</p>}
        </Fragment>
      ))}
      {source.role!=='tool' && <details className="result-more"><summary>{uiText("Show original")}</summary>
        <p className="step-note">{source.text}</p>
      </details>}
      {followUps.length > 0 && (
        <div className="result-actions">
          {followUps.map((value, i) => (
            <button
              className="secondary"
              key={i}
              onClick={() =>
                setDraft([get().threads[chatKey]?.draft, value].filter(Boolean).join('\n'), chatKey)
              }
            >
              {value}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
