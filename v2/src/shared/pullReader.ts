import type { PullStatus } from './pullStatus'

export type PullChat = { profile: string; id: string }
type Answer = { supported: false } | { supported: true; chats: Record<string, PullStatus> }

const batchSize = 32,
  parallel = 3,
  cooldown = 60_000,
  remembered = 2000

/**
 * Asks where many chats' work stands, 32 at a time, and hands on each batch as it answers.
 * `current` turns false once another gateway is open. Nothing is sent or kept after that.
 */
export function pullReader({
  ask,
  publish,
  now = Date.now,
}: {
  ask: (request: { profile: string; ids: string[]; fresh?: boolean }) => Promise<Answer>
  publish: (
    scope: string,
    change: (chat: PullChat, last?: PullStatus) => PullStatus | undefined,
    chats: PullChat[],
  ) => void
  now?: () => number
}) {
  const checked = new Map<string, number>()
  const busy = new Set<string>()
  // When each chat was last read from GitHub itself.
  const directAt = new Map<string, number>()
  const versions = new Map<string, number>()

  async function read(
    scope: string,
    chats: PullChat[],
    {
      force = false,
      opened = false,
      current = () => true,
    }: { force?: boolean; opened?: boolean; current?: () => boolean } = {},
  ) {
    const id = (chat: PullChat) => JSON.stringify([scope, chat.profile, chat.id])
    // The header, Chat info and the project list each open the same chat. They ask once between them.
    if (opened) chats = chats.filter((chat) => now() - (directAt.get(id(chat)) ?? -Infinity) >= cooldown)
    force ||= opened
    // A few chats asked for on purpose go straight to GitHub and never wait for a slow background read.
    const direct = force && chats.length <= 4
    const due = [...new Map(chats.map((chat) => [id(chat), chat])).values()].filter(
      (chat) =>
        (direct || !busy.has(id(chat))) &&
        (force || now() - (checked.get(id(chat)) ?? -Infinity) >= cooldown),
    )
    const profiles = new Map<string, PullChat[]>()
    for (const chat of due) profiles.set(chat.profile, [...(profiles.get(chat.profile) ?? []), chat])
    const batches = [...profiles].flatMap(([profile, rows]) =>
      Array.from({ length: Math.ceil(rows.length / batchSize) }, (_, at) => ({
        profile,
        rows: rows.slice(at * batchSize, (at + 1) * batchSize),
      })),
    )
    const held = due.map(id).filter((key) => !busy.has(key))
    for (const key of held) busy.add(key)
    const started = new Map(
      due.map((chat) => {
        const key = id(chat)
        if (direct) {
          versions.set(key, (versions.get(key) ?? 0) + 1)
          directAt.set(key, now())
        }
        return [key, versions.get(key) ?? 0]
      }),
    )
    let next = 0
    const work = async () => {
      while (next < batches.length && current()) {
        const { profile, rows } = batches[next++]
        let answer: Answer | undefined
        try {
          answer = await ask({ profile, ids: rows.map((row) => row.id), ...(direct && { fresh: true }) })
        } catch {
          /* The last answer stays. The page says when nothing could be read. */
        }
        if (!current()) return
        // A newer answer for a chat may have arrived while this one was on its way.
        const latest = rows.filter((row) => (versions.get(id(row)) ?? 0) === started.get(id(row)))
        // Without an answer there is no cooldown, so the next read can recover at once.
        if (!answer) for (const row of latest) directAt.delete(id(row))
        if (answer) for (const row of latest) checked.set(id(row), now())
        publish(
          scope,
          (row, last) => {
            if (!answer) return last ?? { state: 'unknown', manual: false, reason: 'unavailable' }
            if (!answer.supported) return { state: 'unknown', manual: false, reason: 'unsupported' }
            return Object.hasOwn(answer.chats, row.id)
              ? answer.chats[row.id]
              : { state: 'unknown', manual: false, reason: 'unmatched' }
          },
          latest,
        )
        // One missing service answers for every chat still waiting.
        if (answer && !answer.supported) next = batches.length
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(parallel, batches.length) }, work))
    } finally {
      for (const key of held) busy.delete(key)
      for (const key of [...checked.keys()].slice(0, Math.max(0, checked.size - remembered))) {
        checked.delete(key)
        directAt.delete(key)
        versions.delete(key)
      }
    }
  }
  return {
    read,
    forget: () => {
      checked.clear()
      directAt.clear()
    },
  }
}
