import { randomUUID } from 'node:crypto'
import {
  linkedSources,
  type LinkedRequest,
  type LinkedSource,
  type LinkedView,
} from '../src/shared/linkedBots'
import { emptyThread, eventIn, updateQuestion } from '../src/shared/messages'
import type { Bot, Chat, DesktopEvent, Ops, Outgoing, Receipt, Thread } from '../src/shared/types'
import type { GatewaySection } from '../src/shared/gateways'
import type { SealedFile } from './continuity'

type Client = {
  roster(): Promise<Bot[]>
  mainSession(bot: Bot): Promise<string | undefined>
  open(input: { profile: string }): Promise<Chat>
  send(input: Outgoing, assigned: (sid: string) => void): Promise<Receipt>
  close(): void
}
type Link = {
  id: string
  profile: string
  token: string
  client: Client
  thread?: Thread
  early: DesktopEvent[]
  sending?: boolean
  offline?: boolean
  readOnly?: boolean
  timer?: ReturnType<typeof setTimeout>
}
const changed = 'This link changed. Reopen the Bot from the list.'

// One private client per open view. Only visible text crosses into the host
// window. The renderer cannot choose a side session, a command or a file grant.
export class LinkedChats {
  private link?: Link
  private choices: GatewaySection[] = []
  private revision = 0
  private saved?: LinkedSource[]
  constructor(
    private owner: string,
    private file: Pick<SealedFile<LinkedSource[]>, 'read' | 'save'>,
    private directory: (refresh: boolean) => Promise<GatewaySection[]>,
    private create: (id: string, emit: (event: DesktopEvent) => void) => Client,
    private readOnly: (id: string) => boolean,
    private publish: (token: string, view: LinkedView) => void,
  ) {}

  async list({ refresh, change }: Ops['linkedBots'][0]) {
    const saved = (this.saved ??= this.file.read() ?? [])
    if (!refresh && !change && !saved.length) return { sources: saved, directory: [] }
    if (change && (typeof change.enabled !== 'boolean' || !this.choices.some((s) => s.id === change.id)))
      throw Error('Refresh the list and choose a gateway.')
    const revision = ++this.revision
    const directory = change ? this.choices : await this.directory(refresh === true)
    if (revision !== this.revision) return { sources: this.saved!, directory: this.choices }
    if (refresh) this.choices = directory
    const sources = linkedSources(saved, directory, this.owner, change)
    if (JSON.stringify(sources) !== JSON.stringify(this.saved)) {
      this.file.save(sources)
      this.saved = sources
      if (this.link && !this.includes(this.link)) this.invalidate(this.link.id)
    }
    return { sources, directory: refresh ? directory : [] }
  }

  private includes({ id, profile }: { id: string; profile: string }) {
    return (
      id !== this.owner && this.saved?.some((s) => s.id === id && s.bots.some((b) => b.profile === profile))
    )
  }

  private state(link: Link): LinkedView {
    const thread = link.thread!
    const rows: LinkedView['rows'] = []
    for (const { role, text } of thread.rows) {
      if ((role === 'assistant' || role === 'user' || role === 'error') && text) rows.push({ role, text })
    }
    const blocked = link.offline
      ? 'Connection lost. Reopen the chat to reconnect.'
      : link.readOnly || this.readOnly(link.id) || thread.readonly || thread.archived
        ? 'This chat is read-only.'
        : thread.prompts.length
          ? 'Open the original gateway to review a pending request.'
          : undefined
    return { rows, running: thread.running, blocked, disconnected: link.offline }
  }

  private event(link: Link, event: DesktopEvent) {
    if (this.link !== link || link.offline || !('profile' in event) || event.profile !== link.profile) return
    if (event.kind !== 'chat' && event.kind !== 'request' && event.kind !== 'connection') return
    if (!link.thread) {
      link.early.push(event)
      return
    }
    if (event.kind === 'connection') {
      if (event.state === 'online') return
      link.offline = true
    } else {
      if (event.sid !== link.thread.sid) return
      if (event.kind === 'chat' && event.type === 'session.replay_gap') link.offline = true
      else
        link.thread =
          event.kind === 'request' ? updateQuestion(link.thread, event.request) : eventIn(link.thread, event)
    }
    link.timer ??= setTimeout(() => {
      link.timer = undefined
      if (this.link === link) this.publish(link.token, this.state(link))
    }, 60)
  }

  async request(q: LinkedRequest): Promise<LinkedView | undefined> {
    if (typeof q.token !== 'string' || !q.token || q.token.length > 128) throw Error(changed)
    if (q.action === 'close') {
      if (this.link?.token === q.token) this.close()
      return
    }
    if (q.action === 'open') {
      if (!this.includes(q)) throw Error(changed)
      this.close()
      const { id, profile, token } = q
      const client = this.create(id, (event) => this.event(link, event))
      const link: Link = { id, profile, token, client, early: [] }
      this.link = link
      try {
        const roster = await client.roster()
        if (this.link !== link || !roster.some((b) => b.id === profile && !b.hidden && !b.members))
          throw Error(changed)
        link.readOnly = roster.some((b) => b.gatewayReadOnly)
        const chat = await client.open({ profile })
        if (this.link !== link) throw Error(changed)
        link.thread = { ...emptyThread(profile), ...chat }
        for (const event of link.early.splice(0)) this.event(link, event)
        return this.state(link)
      } catch (error) {
        if (this.link === link) this.close()
        throw error
      }
    }
    const link = this.link
    if (q.action !== 'send' || !link?.thread || q.token !== link.token || !this.includes(link))
      throw Error(changed)
    const view = this.state(link)
    if (view.blocked || view.running || link.sending)
      throw Error(view.blocked || 'Wait for the reply to finish.')
    if (typeof q.text !== 'string' || !q.text.trim() || q.text.length > 100000)
      throw Error('Check your message.')
    link.sending = true
    const id = randomUUID()
    const text = q.text.trim()
    const before = link.thread.rows.length
    try {
      const roster = await link.client.roster()
      const bot = roster.find((b) => b.id === link.profile && !b.hidden && !b.members)
      if (this.link !== link) throw Error(changed)
      if (!bot || (await link.client.mainSession(bot)) !== link.thread.sid) {
        if (this.link === link) this.invalidate(link.id)
        throw Error(changed)
      }
      if (this.link !== link) throw Error(changed)
      link.readOnly = roster.some((b) => b.gatewayReadOnly)
      const checked = this.state(link)
      if (checked.blocked || checked.running) {
        this.publish(link.token, checked)
        throw Error(checked.blocked || 'Wait for the reply to finish.')
      }
      const receipt = await link.client.send(
        { profile: link.profile, sid: link.thread.sid, text, files: [], id },
        (sid) => {
          if (link.thread) link.thread.sid = sid
        },
      )
      if (this.link !== link || receipt.status === 'unknown') {
        link.offline = true
        if (this.link === link) this.publish(link.token, this.state(link))
        throw Error('Delivery is unconfirmed. Check the original chat before sending again.')
      }
      const rows = link.thread.rows
      link.thread = {
        ...link.thread,
        sid: receipt.sid,
        rows: [...rows.slice(0, before), { id, role: 'user', text, time: Date.now() }, ...rows.slice(before)],
      }
      if (receipt.status === 'terminal') {
        try {
          const chat = await link.client.open({ profile: link.profile })
          if (chat.sid !== receipt.sid) throw Error(changed)
          link.thread = { ...emptyThread(link.profile), ...chat }
        } catch {
          // The send succeeded. Reconnect to check history without resending.
          link.offline = true
        }
      }
      return this.state(link)
    } finally {
      link.sending = false
    }
  }

  uses(source: string) {
    return this.link?.id === source
  }

  accessChanged(source: string) {
    const link = this.link
    if (link?.thread && (source === this.owner || source === link.id))
      this.publish(link.token, this.state(link))
  }

  invalidate(source: string) {
    if (this.link?.id !== source) return
    const { token } = this.link
    this.close()
    this.publish(token, { rows: [], running: false, blocked: changed, disconnected: true })
  }

  close() {
    const link = this.link
    this.link = undefined
    clearTimeout(link?.timer)
    link?.client.close()
  }
}
