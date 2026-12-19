import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { cardsFor, reviewDetails, type Card } from './shared/chatCards'
import type { Message, Thread } from './shared/types'

// The wire ID deliberately omits some reviewed terms. Use the complete
// display revision for local editors, never for authorizing a submission.
// Parsed cards are immutable and already cached by their source message.
const revisions = new WeakMap<Card, string>()
export function cardRevision(card: Card) {
  let revision = revisions.get(card)
  if (!revision) {
    revision = bytesToHex(sha256(new TextEncoder().encode(reviewDetails(card)))) + '/' + (card.deadline ?? '')
    revisions.set(card, revision)
  }
  return revision
}

export function reviewScope(
  owner: string,
  chatKey: string,
  thread: Pick<Thread, 'profile' | 'sid'>,
  source: Message,
) {
  return JSON.stringify([owner, chatKey, thread.profile, thread.sid, source.callId, source.id])
}

// Every stack in a chat shares the same projection. Draft text and
// unrelated progress are deliberately absent from the subscription.
function project(t: Thread, owner: string) {
  return {
    owner,
    profile: t.profile,
    sid: t.sid,
    generation: t.generation,
    rows: t.rows,
    queued: t.queued,
    running: t.running,
    cachedAt: t.cachedAt,
    readonly: t.readonly,
    archived: t.archived,
    loading: t.loading,
    error: t.error,
    submitting: t.submitting,
    held: t.held,
    prompts: t.prompts.length,
  }
}
export type ReviewThread = ReturnType<typeof project>
const projections = new WeakMap<Thread, ReviewThread>()
export function reviewThread(t: Thread, owner: string) {
  const prior = projections.get(t)
  if (prior?.owner === owner) return prior
  const view = project(t, owner)
  projections.set(t, view)
  return view
}

function append<K>(index: Map<K, number[]>, key: K, at: number) {
  const hits = index.get(key)
  if (hits) {
    if (hits.at(-1) !== at) hits.push(at)
  } else index.set(key, [at])
}

function firstAfter(positions: number[], at: number) {
  let lo = 0,
    hi = positions.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (positions[mid] <= at) lo = mid + 1
    else hi = mid
  }
  return lo
}

// Index each immutable transcript once. Keep the original objects and their
// order, including failed order tools that revoke a quote without a new card.
// decisionState and reviewWindow remain the authority on these candidates.
function indexReviews(rows: Message[]) {
  const positions = new Map<Message, number>()
  const answers = new Map<string, number[]>()
  const replacements = new Map<Card['kind'], number[]>()
  const humans: number[] = []
  const orders: number[] = []
  let lastUser = -1
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!positions.has(row)) positions.set(row, i)
    if (row.role === 'user') {
      lastUser = i
      if (!row.decision && !row.delivery && !row.protectedTurn) humans.push(i)
    }
    if (row.decision) append(answers, row.decision.id, i)
    if ((row.role === 'tool' && row.name === 'order_card') || row.decision?.kind === 'order') orders.push(i)
    for (const card of cardsFor(row)) append(replacements, card.kind, i)
  }
  const orderRows = orders.map((i) => rows[i])
  return {
    positions,
    lastUser,
    orderRows,
    catalogBefore(source: Message) {
      const at = positions.get(source) ?? -1
      const items = replacements.get('shopping') ?? []
      return items.slice(0, firstAfter(items, at - 1)).map((i) => rows[i])
    },
    later(source: Message, card: Card, ids: string[]) {
      const at = positions.get(source) ?? -1
      const relevant = new Set<number>()
      function add(list?: number[], limit = Infinity) {
        if (!list) return
        const start = firstAfter(list, at)
        for (let i = start; i < list.length && i - start < limit; i++) relevant.add(list[i])
      }
      for (const id of ids) add(answers.get(id))
      if (card.priorId) add(answers.get(card.priorId))
      add(replacements.get(card.kind))
      if (card.kind === 'order' || card.kind === 'shopping') add(orders)
      // Only the first human turn and the two-turn draft cutoff matter.
      if (card.kind === 'ask' || card.kind === 'draft') add(humans, 2)
      return [...relevant].sort((a, b) => a - b).map((i) => rows[i])
    },
  }
}

const reviews = new WeakMap<Message[], ReturnType<typeof indexReviews>>()
export function cardReviews(rows: Message[]) {
  let review = reviews.get(rows)
  if (!review) {
    review = indexReviews(rows)
    reviews.set(rows, review)
  }
  return review
}
