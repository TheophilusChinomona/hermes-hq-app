import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { finishedReply } from '../src/shared/chatPreview'
import { toMessages } from '../src/shared/messages'
import { millis, record, string } from '../src/shared/identity'
import type { Bot, Question } from '../src/shared/types'
import type { AlertChat, AlertHandlers, AlertSource } from './backgroundAlerts'
import { decisionInfo } from './claw/decision'
import { liveChats, liveRank } from './liveChats'
import { Profiles } from './profiles'
import { outsideChat } from '../src/shared/sessionVisibility'
import { readTranscriptPage } from './transcriptPage'

const rank = liveRank
const rosterGap = 60000

/** Hermes lists the chats that work or wait without opening any of them. */
export function hermesAlerts(
  client: GatewayClient,
  { changed }: AlertHandlers,
  connect?: (profile: string) => GatewayClient,
): AlertSource {
  const activity = liveChats(() => client)
  const tips = new Map<string, string>()
  const profiles = new Profiles(() => client)
  const owners = new Map<string, string>()
  const working = new Set<string>()
  const readers = new Set<GatewayClient>()
  let bots: Bot[] = [],
    rosterAt = 0,
    dirty = true
  client.on('event', (event) => {
    if (event.type === 'gateway.ready') activity.recheck()
    else if (event.type !== 'sessions.changed') return
    const changes = record(event.payload).changes
    for (const row of Array.isArray(changes) ? changes.slice(0, 500) : []) {
      const { profile, session_ids: ids } = record(row)
      if (typeof profile !== 'string' || !Array.isArray(ids)) continue
      for (const id of ids.slice(0, 500)) if (typeof id === 'string') owners.set(id, profile)
    }
    while (owners.size > 5000) owners.delete(owners.keys().next().value!)
    dirty = true
    changed()
  })
  client.start()
  client.drain()
  const statuses = () => activity.read()
  return {
    async read() {
      let live = await statuses()
      if (
        dirty ||
        Date.now() - rosterAt >= rosterGap ||
        [...working].some((id) => !rank[live.get(id)?.status ?? ''])
      ) {
        dirty = false
        try {
          bots = (await profiles.list()).filter((b) => !b.hidden)
        } catch (error) {
          dirty = true
          throw error
        }
        rosterAt = Date.now()
        // A turn can start while the roster is read. Its own message is not a reply.
        live = await statuses()
      }
      working.clear()
      for (const [id, { status }] of live) if (rank[status]) working.add(id)
      const chats: AlertChat[] = []
      const own = new Set<string>()
      for (const bot of bots) {
        const row = profiles.rows.get(bot.id)
        const main = row?.canonical_session
        const last = string(row?.last_session?.id)
        if (last && !owners.has(last)) owners.set(last, bot.id)
        if (!main?.id) continue
        const ids = [main.resolved_id, main.id].filter((id): id is string => !!id)
        const current = ids.map((id) => live.get(id)).find((state) => state && rank[state.status])
        for (const id of ids) own.add(id)
        tips.set(main.id, ids[0])
        chats.push({
          sid: main.id,
          profile: bot.id,
          main: true,
          at: millis(main.last_active),
          preview: string(main.preview),
          busy: !!current,
          waiting: current?.status === 'waiting',
        })
      }
      const shown = new Set(bots.map((b) => b.id))
      for (const [sid, { status, at, preview, source }] of live) {
        const profile = owners.get(sid)
        if (own.has(sid) || !profile || !shown.has(profile)) continue
        chats.push({
          sid,
          profile,
          main: false,
          at,
          preview,
          busy: !!rank[status],
          waiting: status === 'waiting',
          ...(outsideChat({ id: sid, source }) ? { outside: true } : {}),
        })
      }
      return { names: new Map(bots.map((b) => [b.id, b.name])), chats }
    },
    // A roster preview does not say who wrote it. A turn that failed, or one Bot
    // answering another, must not read as a reply for the person.
    async verify({ profile, sid }) {
      const id = tips.get(sid) ?? sid
      const own = profile === 'default' ? undefined : connect?.(profile)
      if (profile !== 'default' && !own) return
      if (own) {
        readers.add(own)
        own.start()
        own.drain()
      }
      try {
        const page = await readTranscriptPage(own ?? client, id, 48)
        if (
          page.available === false ||
          page.reset ||
          (page.session_id && page.session_id !== id) ||
          !page.rows?.length
        )
          return
        return finishedReply(toMessages(page.rows))
      } finally {
        if (own) {
          readers.delete(own)
          own.kill()
        }
      }
    },
    stale: () => {
      dirty = true
    },
    close: () => {
      client.kill()
      for (const reader of readers) reader.kill()
    },
  }
}

type ClawReader = {
  roster(input: {}): Promise<Bot[]>
  activity(): Promise<AlertChat[]>
  tools(profile: string): {
    listen?(receive: (name: string, payload: Record<string, unknown>) => void): () => void
  }
  close(): void
}
/** OpenClaw also announces each approval and question, so its alert can name it. */
export function clawAlerts(
  chat: ClawReader,
  { changed, asked, settled }: AlertHandlers,
  named: (bots: Bot[]) => Bot[] = (bots) => bots,
): AlertSource {
  let bots: Bot[] = []
  let listening = false
  const receive = (name: string, payload: Record<string, unknown>) => {
    if (name === 'connection.closed') {
      listening = false
      return changed()
    }
    if (name === 'connection.gap' || name === 'sessions.changed') return changed()
    const asks = /^(?:(?:exec|plugin|openclaw)\.approval|question)\.(requested|removed|resolved)$/.exec(name)
    if (!asks && name !== 'session.approval') return
    const over = asks ? asks[1] !== 'requested' : payload.phase === 'terminal'
    if (name.startsWith('question.')) {
      const id = 'question:' + string(payload.id)
      return over ? settled(id) : ask(id, string(payload.sessionKey), clawQuestion(id, payload))
    }
    const item = asks ? payload : record(payload.approval)
    const from = asks ? name.split('.')[0] : string(item.kind)
    const family =
      from === 'plugin' ? 'plugin' : from === 'openclaw' || from === 'system-agent' ? 'system-agent' : 'exec'
    const info = decisionInfo(item, family)
    const id = family + ':' + info.id
    if (over) return settled(id)
    if (info.invalid || info.expired) return
    ask(id, info.sid || string(payload.sessionKey), {
      id,
      type: 'approval',
      generation: 0,
      expiresAt: info.expiresAt || undefined,
      title: info.title,
      detail: info.command,
    })
  }
  const ask = (id: string, sid: string, question: Question | undefined) => {
    const bot = bots.find((b) => b.session === sid || sid.startsWith('agent:' + b.id + ':'))
    if (bot && question) asked({ id, profile: bot.id, sid, question })
  }
  return {
    async read() {
      bots = named(await chat.roster({})).filter((b) => !b.hidden)
      if (!listening && bots[0]) {
        chat.tools(bots[0].id).listen?.(receive)
        listening = true
      }
      const shown = new Set(bots.map((b) => b.id))
      return {
        names: new Map(bots.map((b) => [b.id, b.name])),
        chats: (await chat.activity()).filter((row) => shown.has(row.profile)),
      }
    },
    close: () => chat.close(),
  }
}
function clawQuestion(id: string, payload: Record<string, unknown>): Question | undefined {
  const [first] = Array.isArray(payload.questions) ? payload.questions.map(record) : []
  const expiresAt = millis(payload.expiresAtMs) || undefined
  if (!first || (expiresAt && expiresAt <= Date.now())) return
  return {
    id,
    type: 'clarify',
    generation: 0,
    title: string(first.question) || string(first.header),
    expiresAt,
  }
}
