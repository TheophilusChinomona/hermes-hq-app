// An approval raised by the request a live call is waiting on. The voice asks for it, and the
// person's next words answer it. The decision rules match Hermes 1.1 (store/voice-prompts.ts).
// Which cards are asked, the words, and when an answer counts are the same on iPhone and iPad.
import { isSchedule, placeLines } from './approvalCard'
import { record } from './identity'
import { replayedVoiceEvent, type LiveEvent } from './liveVoice'
import { uiText } from './localization'
import { maskSecrets } from './maskSecrets'
import type { Question, Thread } from './types'

export type SpokenDecision = 'once' | 'deny'
export type VoiceApproval = {
  /** The same card, also after a reconnect gave it a new frame. */
  key: string
  q: Question
  /** What the voice says. */
  speech: string
  /** What is approved, in the words of the question. Missing when the card must be read in chat. */
  what?: string
}
const spokenLimit = 160
export const reviewInChat = 'I need your approval in the chat.'
export const stillOpen = 'The approval is still open. Say yes or no.'
export const waitsInChat = 'That request is waiting for you in the chat.'
export const unconfirmed = 'I could not confirm that. Check the approval in the chat.'
const sentence = 'Hermes wants to %@. Should it go ahead? Say yes or no.'
const collapse = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim()
const parts = (q: Question): unknown[] => {
  try {
    const list: unknown = JSON.parse(q.context ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}
const word = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** What the card approves, as "Hermes wants to …" continues it. */
function approvalWhat(q: Question) {
  const [, , path, , host, , , , , , label] = parts(q)
  const kind = q.approval?.kind
  const command = word(q.detail)
  if (kind === 'access' && word(path)) return 'use the folder ' + word(path)
  if (kind === 'network' && (word(label) || word(host))) return 'reach ' + (word(label) || word(host))
  if (isSchedule(kind)) return command
  return word(q.title) && q.title !== 'Allow this action?' ? word(q.title) : command && 'run ' + command
}
/** Hermes names computer use only by the rule it matches and the line it shows. */
function usesComputer(q: Question) {
  const [, , , , , , tool, , key, keys, , command] = parts(q)
  return word(tool) === 'computer_use' || word(command).startsWith('computer_use:') ||
    [key, ...(Array.isArray(keys) ? keys : [])].some((value) => word(value).startsWith('cua:'))
}

/** The words to ask with, or nothing when this card is for the chat only. */
function askable(q: Question, thread: Thread): string | undefined {
  const card = q.approval
  if (q.type !== 'approval' || !card || thread.readonly || thread.profile.startsWith('room:')) return
  if (q.operation || q.targets || q.protectedKind || q.site || q.questions || q.multi) return
  // Hermes must offer both plain answers. A voice never gives a lasting one.
  if (!q.choices?.includes('once') || !q.choices.includes('deny')) return
  // An unknown kind, several or unreadable jobs, a change to a saved job, or an effect outside.
  if (card.unclear || card.kind === 'schedule_edit' || (card.jobs?.length ?? 0) > 1 || card.effect) return
  // A place the card warns about, which includes this computer.
  const mounts = record(record(parts(q)[21]).mounts)
  if (placeLines(card.place)?.line.warn || (card.place && mounts.host_access === true) || usesComputer(q)) return
  // Secrets go first, so that half of one is never left. Words that would be cut are read in chat.
  const what = collapse(maskSecrets(approvalWhat(q)))
  return what.length <= spokenLimit && tokens(what).length ? what : undefined
}

/** The card a call waits on. Questions are not approvals, and an answered card asks nothing. */
export function liveApproval(thread?: Thread, now = Date.now()): VoiceApproval | undefined {
  const q = thread?.prompts[0]
  if (!q || !thread.sid || q.type === 'clarify' || q.approvalSent) return
  if (thread.error || thread.cachedAt || thread.loading || thread.promptDisconnected) return
  if (q.expiresAt != null && q.expiresAt <= now) return
  const key = JSON.stringify([thread.profile, thread.sid, q.type, q.approvalId ?? q.id, q.generation,
    q.title, q.detail ?? '', q.choices ?? [], q.context ?? ''])
  const what = askable(q, thread)
  return {
    key, q, what,
    speech: what
      ? uiText(sentence).replace('%@', () => what.replace(/[.!?]+$/, ''))
      : uiText(reviewInChat),
  }
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// A refusal word anywhere wins: "Okay, don't run it", "sure... no wait" and "yeah no" all deny.
const no =
  /(?:^| )(?:no|nope|nah|not|never|never mind|don't|dont|do not|deny|denied|reject|cancel|stop|abort|refuse|negative)(?= |$)|n't(?= |$)/
// An approval is the whole answer: yes words, maybe joined by "and", with a lead-in and a polite
// tail. A condition, a hesitation, a cut-off sentence or a question leaves the card open.
const yesWords =
  "yes|yeah|yep|yup|sure|ok|okay|alright|all right|approve|approved|approve it|allow|allowed|allow it|confirm|confirmed|go ahead|go for it|do it|run it|proceed|please do|fine|absolutely|definitely|of course|sounds good|correct"
/** More that answers "Should it go ahead?", when it is all that was said. */
const wholeYes = `${yesWords}|it should|that's fine|that is fine`
const yes = new RegExp(
  `^(?:(?:hermes|um|uh|well|oh) )*(?:${wholeYes})(?: (?:and )?(?:${wholeYes}))*(?: (?:please|thanks|thank you|hermes))*$`,
)

/** A clear yes allows once, a refusal anywhere denies, and anything else leaves the card open. */
export function spokenApproval(transcript: string): SpokenDecision | null {
  const said = normalize(transcript)
  if (no.test(said)) return 'deny'
  return !/[?\uff1f\u061f]/.test(transcript) && yes.test(said) ? 'once' : null
}

/** Words that open with a yes, whatever comes after it: "Yes, send it". */
const opensYes = new RegExp(`^(?:(?:hermes|um|uh|well|oh) )*(?:${yesWords})(?= |$)`)

const tokens = (text: string) => normalize(text).match(/\p{Script=Han}|[^\s\p{Script=Han}]+/gu) ?? []
const at = (outer: string[], inner: string[], from = 0) => {
  for (let i = from; i + inner.length <= outer.length; i++) if (inner.every((token, j) => outer[i + j] === token)) return i
  return -1
}
const spots = (outer: string[], inner: string[]) => {
  const found: number[] = []
  for (let i = at(outer, inner); i >= 0; i = at(outer, inner, i + 1)) found.push(i)
  return found
}

const digits = /^(?:\p{N}+|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|million|[零〇一二两三四五六七八九十百千万])$/u
/** Captions write "8am" as "eight a.m.", so every number counts as the same word. */
const spokenTokens = (text: string) =>
  tokens(text.replace(/\b([ap])\.\s?m\b\.?/gi, '$1m').replace(/(\p{N})(?=\p{L})|(\p{L})(?=\p{N})/gu, '$& '))
    .map((token) => (digits.test(token) ? '#' : token))
    .filter((token, i, all) => token !== '#' || all[i - 1] !== '#')

/** How many of `wanted` appear in `said` in the same order. */
function inOrder(wanted: string[], said: string[]) {
  let row = new Array<number>(said.length + 1).fill(0)
  for (const token of wanted) {
    const next = [0]
    for (let i = 0; i < said.length; i++) next.push(token === said[i] ? row[i] + 1 : Math.max(row[i + 1], next[i]))
    row = next
  }
  return row[said.length]
}
/** The voice said this card's question, from its opening words to "Should it go ahead". */
function saidQuestion(voiced: string, what: string) {
  const [opening, rest] = uiText(sentence).split('%@')
  const closing = spokenTokens(rest.split(/[?？]/)[0])
  const said = spokenTokens(voiced)
  const wanted = spokenTokens(what)
  // The card may hold the closing words itself. The question ends with the ones after them.
  const inner = spots(wanted, closing).length
  // A caption may spell the name another way.
  const start = spokenTokens(opening).filter((token) => token !== 'hermes')
  return spots(said, start).some((from) => {
    const end = spots(said, closing).filter((i) => i >= from + start.length)[inner]
    return end !== undefined && inOrder(wanted, said.slice(from + start.length, end)) * 5 >= wanted.length * 4
  })
}

/** Quiet that ends what the person said, as Hermes measures it. */
const settle = 1500
/** The same when nothing but the next words would tell that the person went on: after they did once, and in a call whose
 * engine never says that someone began to speak. */
const resettle = 3000
/** Speech that began, or a partial transcript, whose words never come. The question waits no longer than this either. */
const lateFinal = 6000
/** Sound that runs on this long after the last transcript has words that are not transcribed yet. */
const runOn = 700
/** Words begun this soon after the engine missed some sound may be the end of a longer sentence. */
const missed = 900
/** Transcripts of the voice's own sound can trail it by this much. */
const echo = 700
/** A cut into the voice, or a sound over it, is transcribed within this time. */
const cutIn = 2500
/** A question the voice has not begun by now was dropped by the engine. */
const lateAsk = 3000
/** A clear answer that did not count is met with a reminder, no oftener than this and no more than so many times. */
const remindEvery = 5000
const reminders = 3
/** A yes this soon after a card went away was meant for that card. */
const lateYes = 5000

/** Where the call stood when the person began to speak. */
type Begun = {
  /** An answer counted: the question was heard and the voice was quiet. */
  clean: boolean
  /** The card that was asked. */
  card?: string
  /** A card was shown, or had just gone. */
  near: boolean
  /** The voice was sounding. */
  over: boolean
  /** Too late to be the voice's own sound. Words that came alone trail theirs, so they need longer. */
  own: boolean
}
type Utterance = {
  texts: Map<string, Begun & { text: string; tail: string; final: boolean }>
  last: number
  /** The person paused and went on, and the engine does not say which words are whose. */
  resumed?: boolean
  /** Some of what was said was never transcribed. */
  broken?: boolean
}
type Asked = {
  key: string
  what: string
  speech: string[]
  /** What the voice said since the question went to it. */
  voiced: string
  heard: boolean
  /** Heard to its end, and the voice went quiet. An answer counts from here. */
  ready: boolean
  at: number
  again: boolean
  /** The person spoke to it before it was ready. */
  owed: boolean
  /** A clear answer did not count. The voice says that the card is still open. */
  remind?: boolean
  reminds: number
  remindedAt: number
}
/** `spent`: the words were a yes or no for a card. They must not become a request. */
export type ApprovalStep = { spent?: boolean } & (
  | { kind: 'say'; card: VoiceApproval }
  | { kind: 'answer'; card: VoiceApproval; value: SpokenDecision }
  /** The person finished talking and no card took the words. */
  | { kind: 'other' }
)
/** `chat`: only touch settles it. `sent`: a spoken answer is on its way. */
export type ApprovalState = 'asking' | 'ready' | 'sent' | 'chat'

/**
 * One call's cards. Words answer a card only when the person began them after hearing its whole
 * question, and they go to one card at most. A question that was cut off is asked once more, then
 * left to the chat. Time and sound come from the caller.
 */
export class ApprovalVoice {
  private asked = new Set<string>()
  private sent = new Set<string>()
  private left = new Set<string>()
  /** The card the voice asked last. Only this one can be answered by voice. */
  private open?: Asked
  private words?: Utterance
  /** Speech the engine noticed and has not captioned yet, oldest first. */
  private starts: (Begun & { item?: string; at: number; mic?: boolean })[] = []
  /** Since when there was always such speech. */
  private startsSince = 0
  /** The person's sound, or the start of it, was last noticed. */
  private soundAt = -Infinity
  /** The same without clicks, and as it was before the last start. */
  private talkAt = -Infinity
  private talkBefore = -Infinity
  /** Sound that will never be transcribed. */
  private lostAt = -Infinity
  /** The microphone came on, or words were given up. A transcript without a start since then can be of older words. */
  private freshAt = -Infinity
  private muted = false
  /** Someone began to speak since the last transcript. */
  private started = false
  private voiceAt = -Infinity
  private sounding = false
  private cutAt = -Infinity
  private shown?: string
  private shownAt = 0
  private toldAt = -Infinity
  private goneAt = -Infinity
  private frames = new Set<string>()
  /** Items that ended with their utterance. A late correction is not a new answer. */
  private done = new Set<string>()

  /** `noticed`: this call is told when the person begins to speak. Words that come alone then began at no known time, so
   * they approve nothing. True from the start for an engine whose microphone HQ hears itself. */
  constructor(private noticed = false) {}

  /** The person is saying something that is not decided yet. */
  get talking() {
    return !!this.words || !!this.starts.length
  }
  state(card: VoiceApproval | undefined): ApprovalState | undefined {
    if (!card) return
    if (!card.what || this.left.has(card.key)) return 'chat'
    if (this.sent.has(card.key)) return 'sent'
    if (this.open?.key === card.key) return this.open.ready ? 'ready' : 'asking'
    return this.asked.has(card.key) ? 'chat' : 'asking'
  }
  /** A request the engine hands over now may be the answer to a card, or a late one. */
  holds(card: VoiceApproval | undefined, now: number) {
    const state = this.state(card)
    return (!!state && state !== 'chat') || now - this.goneAt < lateYes ||
      this.starts.some((s) => s.near) || [...this.words?.texts.values() ?? []].some((t) => t.near)
  }
  /** The answer did not reach Hermes, so the card waits for touch. */
  leave(card: VoiceApproval) {
    this.left.add(card.key)
  }
  /** The person was told that the card is still open. */
  tell(now: number) {
    this.toldAt = now
    if (this.open) {
      this.open.remind = false
      this.open.remindedAt = now
    }
  }
  told(now: number) {
    return now - this.toldAt < lateYes
  }
  /** `started`: the engine noticed the speech itself. Otherwise only its words came, which trail it. */
  private begin(now: number, started = false): Begun {
    const { open } = this
    return {
      clean: !!open?.ready && !this.sounding && now - this.voiceAt >= echo && now - this.lostAt >= missed,
      card: open?.key,
      near: !!this.shown || now - this.goneAt < lateYes,
      over: this.sounding,
      own: !this.sounding && now - this.voiceAt >= (started ? echo : settle),
    }
  }

  /** Every transcript and interruption of the call, as it arrives. */
  hear(event: LiveEvent, now: number) {
    if ((event.kind === 'input' || event.kind === 'output') && replayedVoiceEvent(this.frames, event.eventId)) return
    if (event.kind === 'speech') return event.is ? this.sound(event.is, now) : this.begins(now, undefined, true)
    if (event.kind === 'interrupt') return this.interrupted(event, now)
    if (event.kind === 'output') {
      if (!event.text) return
      this.voiceAt = now
      const { open } = this
      if (!open || open.ready) return
      open.voiced = (open.voiced + event.text).slice(-4000)
      open.heard ||= saidQuestion(open.voiced, open.what)
      return
    }
    if (event.kind !== 'input' || (!event.text && !event.final) || (event.item && this.done.has(event.item))) return
    const item = event.item ?? ''
    if (this.muted) {
      // The end of a sentence the mute cut off.
      if (item) this.done.add(item)
      return
    }
    let prior = this.words?.texts.get(item)
    // Without a name or an end, only the first piece after a start settles one. A transcript can be of the
    // words before the ones being said now, and more of its pieces settle nothing.
    const pieces = !item && event.final === undefined
    if (!prior) {
      const start = this.captioned(item, pieces)
      const begun = start ?? this.begin(now)
      if (!event.text) return
      if (!start && (this.noticed || now - this.freshAt < cutIn)) begun.clean = false
      prior = { ...begun, clean: begun.clean && now - this.cutAt >= cutIn, text: '', tail: '', final: false }
      this.cutAt = -Infinity
    } else if (!item && (!pieces || this.started)) {
      const begun = this.captioned(item, pieces)
      prior.clean &&= begun?.clean ?? true
      if (pieces && begun) {
        this.words!.resumed = true
        // The next sentence, not the rest of a word.
        prior.text += ' '
        prior.tail = ''
      }
    }
    this.started = false
    this.words ??= { texts: new Map(), last: now }
    this.words.texts.set(item, {
      ...prior,
      // A final transcript replaces its own partial one, and without an item it follows the last.
      text: ((!event.final ? prior.text : !item && prior.final ? prior.text + ' ' : '') + event.text).slice(-8000),
      // An engine that marks no transcript as final gives nothing more to wait for.
      final: event.final ?? !item,
      // What came after the last pause.
      tail: ((event.final ? '' : prior.tail) + event.text).slice(-8000),
    })
    this.words.last = now
  }
  /** Takes the start of the speech a new transcript belongs to. */
  private captioned(item: string, pieces: boolean): Begun | undefined {
    if (pieces) return this.starts.shift()
    const own = item ? this.starts.findIndex((s) => s.item === item) : -1
    // Captions can trail the next sentence. Without a name, one caption settles one start.
    const index = own >= 0 ? own : this.starts.findIndex((s) => !s.item)
    return index < 0 ? undefined : own >= 0 ? this.starts.splice(0, own + 1)[own] : this.starts.splice(index, 1)[0]
  }
  private begins(now: number, item?: string, mic?: boolean) {
    this.noticed = true
    if (this.muted) {
      if (item) this.done.add(item)
      return
    }
    if (!this.starts.length) this.startsSince = now
    this.starts.push({ ...this.begin(now, true), item, at: now, mic })
    if (this.starts.length > 20) this.starts.shift()
    this.started = true
    this.talkBefore = this.talkAt
    this.soundAt = this.talkAt = now
  }
  /** What the microphone hears between one start and the next. */
  private sound(is: 'on' | 'noise' | 'lost' | 'over', now: number) {
    if (this.muted) return
    if (is === 'over') {
      this.cutAt = now
      return
    }
    if (is === 'noise') {
      // Once words are on their way it stays: it may be the start of a short "no".
      if (!this.words && this.starts.at(-1)?.mic) {
        this.starts.pop()
        this.talkAt = this.talkBefore
      }
      return
    }
    if (is === 'lost') {
      this.lostAt = now
      for (const part of [...this.starts, ...this.words?.texts.values() ?? []]) part.clean = false
      return
    }
    // Sound that never paused since the microphone came on, or since words were given up, is still the old sentence.
    if (!this.starts.some((s) => s.at >= this.freshAt) && now - Math.max(this.soundAt, this.freshAt) < missed && !this.words)
      this.freshAt = now
    this.soundAt = this.talkAt = now
  }
  private interrupted(event: Extract<LiveEvent, { kind: 'interrupt' }>, now: number) {
    const audible = this.sounding || now - this.voiceAt < 250
    if (event.speech) this.begins(now, event.item)
    else if (audible) this.cutAt = now
    // Captions run ahead of the sound, so a question that was cut off may look complete.
    if (audible && this.open && !this.open.ready) {
      this.open.voiced = ''
      this.open.heard = false
    }
    if (this.words) this.soundAt = now
  }
  /** The microphone went off, so what was being said has no end. Its words can still come. */
  forget() {
    this.drop()
    this.muted = true
  }
  /** The microphone is on again. The words that were cut off may come only now. */
  unmuted(now: number) {
    this.muted = false
    this.freshAt = now
  }
  private drop() {
    for (const item of [...this.words?.texts.keys() ?? [], ...this.starts.map((s) => s.item)]) if (item) this.done.add(item)
    this.words = undefined
    this.starts = []
  }

  /** Run often. `speaking` is whether the voice can be heard right now. */
  tick(now: number, speaking: boolean, card?: VoiceApproval): ApprovalStep | undefined {
    // The voice stopped at some point since the last run.
    if (speaking || this.sounding) this.voiceAt = now
    this.sounding = speaking
    if (card?.key !== this.shown) {
      if (this.shown) this.goneAt = now
      this.shown = card?.key
      this.shownAt = now
    }
    if (this.open?.heard && !this.open.ready && now - this.voiceAt >= echo) {
      this.open.ready = true
      this.open.owed = false
    }
    const judged = this.talking ? this.judge(now, card) : undefined
    if (judged) return judged
    const again = this.askAgain(now, card) ?? this.remind(now, card)
    if (again) return again
    if (!card || this.asked.has(card.key) || speaking || now - this.voiceAt < echo || this.holding(now, this.shownAt)) return
    this.asked.add(card.key)
    this.open = card.what ? this.question(card, now) : undefined
    return { kind: 'say', card }
  }
  /** Someone is talking, so the voice waits. Noise does not hold it back, and nothing does for long. */
  private holding(now: number, since: number) {
    return now - since < lateFinal && (!!this.words || this.starts.some((s) => s.item) || now - this.soundAt < settle)
  }
  /** Whether the person is done. Their words decide only when nothing of what they said can be missing. */
  private judge(now: number, card?: VoiceApproval): ApprovalStep | undefined {
    const { words } = this
    // Each start runs out by itself.
    const old = this.starts.filter((s) => now - s.at >= lateFinal)
    if (old.length) {
      for (const { item } of old) if (item) this.done.add(item)
      this.starts = this.starts.filter((s) => !old.includes(s))
      if (words) words.broken = true
    }
    if (!words) return this.starts.length ? undefined : this.ended(now, [], false, card)
    const texts = [...words.texts.values()]
    const quiet = now - Math.max(words.last, this.soundAt)
    // Sound that never stops, or a transcript that never ends.
    const late = now - words.last >= lateFinal
    const pending = !!this.starts.length || texts.some((part) => !part.final)
    if (quiet < settle ? !late : pending && !(this.starts.length ? now - this.startsSince >= lateFinal : late)) return
    let complete = quiet >= settle && !pending && !words.broken
    if (complete && this.said(texts).value === 'once') {
      if (this.talkAt - words.last > runOn) {
        if (!late) return
        complete = false
      } else if ((words.resumed || !this.noticed) && quiet < resettle) return
    }
    return this.ended(now, texts, complete, card)
  }
  /**
   * What the words come to, always all of them: words of the question after a yes may narrow it. `echo`: they are the
   * question coming back. A clear yes that is in the question too ("go ahead") is the person's, unless it began while
   * the voice was sounding. `counts`: a yes began late enough to be no echo.
   */
  private said(texts: (Begun & { text: string; tail: string })[]) {
    const text = texts.map((part) => part.text).join(' ')
    const value = text ? spokenApproval(text) : null
    const run = this.isEcho(text)
    const echo = run && (value !== 'once' || texts.some((part) => part.over))
    // A yes or no that was clear by itself, after words that make the whole of it unclear.
    const ends = [texts.at(-1)?.tail ?? '', text.match(/[^.!?。！？]+[.!?。！？\s]*$/u)?.[0] ?? '']
    const last = !this.inQuestion(text) && ends.some((end) => spokenApproval(end) && !this.isEcho(end))
    return { text, value: echo ? null : value, echo, last, counts: value !== 'once' || texts.every((part) => part.own) }
  }
  private question(card: VoiceApproval, now: number, again = false): Asked {
    return { key: card.key, what: card.what!, speech: tokens(card.speech), voiced: '', heard: false, ready: false, at: now, again, owed: false,
      reminds: 0, remindedAt: -Infinity }
  }
  private ended(now: number, texts: (Begun & { text: string; tail: string })[], complete: boolean, card?: VoiceApproval): ApprovalStep {
    this.drop()
    if (!complete) this.freshAt = now
    const { text, value, echo, last, counts } = this.said(texts)
    const { open } = this
    const mine = !!open && open.key === card?.key && (!echo || last) && texts.some((part) => part.card === open.key)
    if (value && counts && complete && card?.what && mine && open.ready && texts.every((part) => part.clean && part.card === card.key)) {
      // One answer for each card, whatever becomes of it.
      this.open = undefined
      this.sent.add(card.key)
      return { kind: 'answer', card, value }
    }
    if (mine && (value || last)) open.remind = true
    if (mine && !open.ready) open.owed = true
    const said = normalize(text)
    const spent = texts.some((part) => part.near) &&
      ((echo && !!card && open?.key === card.key) || value === 'once' || /^(?:no|nope|nah|deny|denied)(?: thanks| thank you)?$/.test(said) ||
        (!!card && opensYes.test(said)))
    return { ...(this.askAgain(now, card) ?? this.remind(now, card) ?? { kind: 'other' }), ...(spent ? { spent } : {}) }
  }
  /** The person answered and it did not count. Without a word they would believe that it did. */
  private remind(now: number, card?: VoiceApproval): ApprovalStep | undefined {
    const { open } = this
    if (!open?.remind || !open.ready || !card || card.key !== open.key || this.words || this.sounding || now - this.voiceAt < echo ||
        now - open.remindedAt < remindEvery) return
    // It goes on like this, so the voice may be answering itself.
    if (open.reminds >= reminders) return this.toChat(card)
    open.reminds++
    this.tell(now)
    return { kind: 'say', card: { ...card, speech: uiText(stillOpen) } }
  }
  /** Only touch settles the card from here on. */
  private toChat(card: VoiceApproval): ApprovalStep {
    this.open = undefined
    this.leave(card)
    return { kind: 'say', card: { ...card, what: undefined, speech: uiText(reviewInChat) } }
  }
  /** The person answered a question that was cut off or never captioned. It is asked in full once more. */
  private askAgain(now: number, card?: VoiceApproval): ApprovalStep | undefined {
    const { open } = this
    if (!open?.owed || !card || card.key !== open.key || this.sounding ||
        now - this.voiceAt < settle || now - open.at < lateAsk || this.holding(now, open.at + lateAsk)) return
    if (!open.again) {
      this.open = this.question(card, now, true)
      return { kind: 'say', card }
    }
    return this.toChat(card)
  }
  /** Two or more words as they are in the question. */
  private inQuestion(text: string) {
    const said = tokens(text)
    return said.length > 1 && at(this.open?.speech ?? [], said) >= 0
  }
  /** The question coming back through the microphone, such as "say yes or no", is not the person. */
  private isEcho(text: string) {
    return this.inQuestion(text) || (!!this.open && at(tokens(text), this.open.speech.slice(-3)) >= 0)
  }
}
