import type { Thread } from './types'

/** What a window says is running. The menu bar item shows it while HQ is behind other apps. */
export type LiveRow = {
  id: string
  kind: 'chat' | 'job'
  profile: string
  name: string
  /** The chat's or the job's own title. */
  title?: string
  step?: string
  sid?: string
  job?: string
  state: 'running' | 'done' | 'failed'
  since: number
  ended?: number
}
export type LiveTalk = { name: string; since: number; muted: boolean }
export type LiveProgress = { rows: LiveRow[]; talk?: LiveTalk }
export type LiveChoice = { on: boolean; grouped: boolean }

/** A finished row stays a quarter of an hour, or a minute after a quick reply, as on iPhone. */
export const doneLinger = 15 * 60_000,
  quickLinger = 60_000
export const lingerFor = (row: Pick<LiveRow, 'kind' | 'since' | 'ended'>) =>
  row.kind === 'chat' && (row.ended ?? row.since) - row.since < quickLinger ? quickLinger : doneLinger

export function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000)),
    pad = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600),
    m = Math.floor(s / 60) % 60
  return h ? h + ':' + pad(m) + ':' + pad(s % 60) : m + ':' + pad(s % 60)
}

type Working = Omit<LiveRow, 'state' | 'since' | 'ended'>
/** Follows what runs in one window. Finished rows are kept only while the person is away. */
export class LiveFollower {
  private rows = new Map<string, LiveRow>()
  update(working: readonly Working[], failed: (id: string) => boolean, away: boolean, now = Date.now()) {
    const current = new Set(working.map(({ id }) => id))
    for (const item of working) {
      const old = this.rows.get(item.id)
      this.rows.set(item.id, {
        ...item,
        step: item.step || (old?.state === 'running' ? old.step : undefined),
        state: 'running',
        since: old?.state === 'running' ? old.since : now,
      })
    }
    for (const [id, row] of this.rows) {
      if (current.has(id)) continue
      if (row.state === 'running')
        this.rows.set(id, { ...row, state: failed(id) ? 'failed' : 'done', ended: now })
      if (!away || now - (this.rows.get(id)!.ended ?? now) >= lingerFor(this.rows.get(id)!))
        this.rows.delete(id)
    }
    return [...this.rows.values()].sort(
      (a, b) =>
        Number(b.state === 'running') - Number(a.state === 'running') ||
        a.since - b.since ||
        a.id.localeCompare(b.id),
    )
  }
  /** When the next finished row leaves. */
  next(now = Date.now()) {
    const times = [...this.rows.values()]
      .filter((row) => row.ended)
      .map((row) => row.ended! + lingerFor(row) - now)
    return times.length ? Math.max(1, Math.min(...times)) : undefined
  }
  clear() {
    this.rows.clear()
  }
}

export const chatKey = (profile: string, sid: string) => 'chat:' + JSON.stringify([profile, sid])
type Chat = Pick<Thread, 'profile' | 'sid' | 'storedId' | 'requested'>
/** Replies going on in chats this window has not opened, such as one started on a phone. */
export function elsewhere<T extends Chat>(
  threads: Readonly<Record<string, T>>,
  bots: readonly { id: string; name: string; hidden?: boolean }[],
  working: readonly { profile: string; sid: string }[] = [],
  attached: (thread: T) => boolean,
) {
  const known = new Set(
    Object.values(threads)
      .filter(attached)
      .flatMap((t) =>
        [t.sid, t.storedId, t.requested].flatMap((sid) => (sid ? [chatKey(t.profile, sid)] : [])),
      ),
  )
  return working.flatMap(({ profile, sid }) => {
    const bot = bots.find((item) => item.id === profile && !item.hidden)
    return bot && !known.has(chatKey(profile, sid))
      ? [{ id: chatKey(profile, sid), kind: 'chat' as const, profile, name: bot.name, sid }]
      : []
  })
}

const line = (value: unknown, max: number) =>
  typeof value === 'string'
    ? value
        .replace(/[\x00-\x1f\x7f‪-‮⁦-⁩]+/g, ' ')
        .trim()
        .slice(0, max)
    : ''
const id = (value: unknown, max = 600): value is string =>
  typeof value === 'string' && !!value && value.length <= max && !/[\x00-\x1f]/.test(value)
/** The window's words, rebuilt for the menu bar. */
export function readProgress(value: unknown, now = Date.now()): LiveProgress {
  const { rows, talk } = (value && typeof value === 'object' ? value : {}) as {
    rows?: unknown
    talk?: unknown
  }
  const time = (at: unknown) =>
    typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= now + 60_000 ? at : now
  const result: LiveRow[] = []
  for (const item of Array.isArray(rows) ? rows.slice(0, 60) : []) {
    const row = (item ?? {}) as Partial<LiveRow>
    if (
      !id(row.id) ||
      !id(row.profile) ||
      !['chat', 'job'].includes(row.kind!) ||
      !['running', 'done', 'failed'].includes(row.state!) ||
      result.some((other) => other.id === row.id)
    )
      continue
    result.push({
      id: row.id,
      kind: row.kind!,
      profile: row.profile,
      name: line(row.name, 60) || row.profile.slice(0, 60),
      state: row.state!,
      since: time(row.since),
      ...(line(row.title, 80) ? { title: line(row.title, 80) } : {}),
      ...(line(row.step, 80) ? { step: line(row.step, 80) } : {}),
      ...(id(row.sid) ? { sid: row.sid } : {}),
      ...(id(row.job) ? { job: row.job } : {}),
      ...(row.ended ? { ended: time(row.ended) } : {}),
    })
  }
  const call = talk && typeof talk === 'object' ? (talk as Partial<LiveTalk>) : undefined
  return {
    rows: result,
    ...(call
      ? { talk: { name: line(call.name, 60) || 'Talk', since: time(call.since), muted: call.muted === true } }
      : {}),
  }
}
