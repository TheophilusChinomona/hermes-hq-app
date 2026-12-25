import { rows, text, type Data } from './fields'
import { worded, type Page } from './page'

// What left the waiting list during this visit, newest first.
type Outcome = { id: string; title: string; agent: string; word: string; detail?: string }
type Kept = {
  recent: Outcome[]
  known: Map<string, { title: string; agent: string }>
  // Requests this page is answering now, with the word the gateway sent meanwhile.
  sending: Map<string, string>
}
const kept = (p: Page): Kept => {
  let state = p.visit.get('answered') as Kept | undefined
  if (!state) p.visit.set('answered', (state = { recent: [], known: new Map(), sending: new Map() }))
  return state
}
function file(state: Kept, outcome: Outcome) {
  state.recent = [outcome, ...state.recent.filter((o) => o.id !== outcome.id)].slice(0, 6)
}
const about = (d: Data) => ({
  title: text(rows(d.questions)[0]?.question) || 'Question',
  agent: text(d.agentId),
})
const elsewhere: Record<string, string> = {
  answered: 'Answered elsewhere',
  cancelled: 'Skipped',
  expired: 'Expired',
}
function resolved(state: Kept, id: string, word: string) {
  const known = state.known.get(id)
  // This page’s own answer says more than the gateway’s notice about it.
  if (!known || state.recent.some((o) => o.id === id)) return
  if (state.sending.has(id)) state.sending.set(id, word)
  else file(state, { id, ...known, word })
}
export function followQuestions(p: Page, waiting: Data[]) {
  const state = kept(p)
  for (const d of waiting) state.known.set(text(d.id), about(d))
  const stop = p.wire.listen?.((name, payload) => {
    if (name === 'question.resolved')
      resolved(state, text(payload.id), elsewhere[text(payload.status)] ?? 'Unavailable')
  })
  if (stop) p.signal.addEventListener('abort', stop, { once: true })
}
// Run an answer and file it. One that fails leaves room for what happened instead.
export async function answering<T>(p: Page, d: Data, word: string, detail: string, send: () => Promise<T>) {
  const state = kept(p)
  const id = text(d.id)
  state.known.set(id, about(d))
  state.sending.set(id, '')
  try {
    const result = await send()
    file(state, { id, ...about(d), word, detail })
    return result
  } catch (e) {
    const other = state.sending.get(id)
    state.sending.delete(id)
    if (other) resolved(state, id, other)
    throw e
  } finally {
    state.sending.delete(id)
  }
}
export function justAnswered(p: Page, waiting: Data[], open: (id: string) => ReturnType<Page['link']>) {
  p.group(
    'Just answered',
    kept(p).recent.map((o) => ({
      ...worded(
        o.title,
        [o.agent && '@' + o.agent, [o.word], o.word === 'Dismissed' ? [o.detail || ''] : o.detail],
        // Still open on the gateway: it can be answered after all.
        waiting.some((d) => d.id === o.id) && open(o.id),
      ),
      tone: o.word === 'Answered' ? ('good' as const) : ('idle' as const),
    })),
    true,
  )
}
