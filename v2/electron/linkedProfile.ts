import { setTimeout as delay } from 'node:timers/promises'
import { parseHead } from '../src/hq/heads/head'
import { isHeadMirror, record, string } from '../src/shared/identity'
import { linkedFace, type LinkedBot, type LinkedTarget } from '../src/shared/linkedBots'
import type {
  LinkedInfo,
  LinkedModels,
  LinkedProfileRequest,
  LinkedProfileResult,
} from '../src/shared/linkedProfile'
import type { Bot, BotEdit, Ops } from '../src/shared/types'
import { modelSelection } from './claw/models'
import { safe } from './claw/fields'
import type { ClawWire } from './claw/page'

type Fields = Record<string, unknown>
/** One private connection to the Bot's gateway. The renderer never names a method or an address. */
export type ProfileSource = {
  /** Every call reads the gateway again. */
  roster(): Promise<Bot[]>
  rpc(
    profile: string,
    method: 'model.options' | 'profiles.get_asset' | 'profiles.describe',
    params: Fields,
  ): Promise<unknown>
  close(): void
} & (
  | {
      engine: 'hermes'
      edit(q: Ops['edit'][0]): Promise<Bot>
      configure(q: Ops['configure'][0]): Promise<Ops['configure'][1]>
    }
  | {
      engine: 'openclaw'
      wire(profile: string): ClawWire
      /** Can this connection change shared agents? */
      managed(): boolean
      /** The drawing is kept beside this gateway's other private appearance. */
      edit(q: Ops['edit'][0]): Promise<Bot>
    }
)
export type ProfileLease = { client: ProfileSource; check(): void; close(): void }

const gone = 'This link changed. Reopen the Bot from the list.'
const changed = 'This Bot changed while you were editing. Reopen Bot Info to see the latest details.'
const readOnly = 'Editing this Bot requires management access on its gateway.'
const rejected = 'The gateway didn’t save all changes. Reopen Edit Bot to check the details.'
const unconfirmed = 'Couldn’t verify the changes on the gateway. Check the Bot before trying again.'
const soul = 'SOUL.md'
const maxInstructions = { hermes: 1_000_000, openclaw: 160_000 }

const words = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length <= limit && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)

/** Reads and changes one linked Bot on its own gateway, without opening that gateway's window. */
export class LinkedProfiles {
  private writes = new Map<string, Promise<unknown>>()
  constructor(
    private includes: (target: LinkedTarget) => boolean,
    private readOnly: (source: string) => boolean,
    private open: (source: string) => ProfileLease,
    private saved: (target: LinkedTarget, bot: Pick<LinkedBot, 'name' | 'face'>) => void,
    private wait: (ms: number) => Promise<unknown> = delay,
  ) {}

  async request(q: LinkedProfileRequest): Promise<LinkedProfileResult> {
    const target = { id: q?.id, profile: q?.profile }
    if (typeof target.id !== 'string' || typeof target.profile !== 'string' || !this.includes(target))
      throw Error(gone)
    if (q.action === 'read' || q.action === 'models' || q.action === 'instructions')
      return this.run(target, q)
    if (!['save', 'face', 'model', 'saveInstructions'].includes(q.action)) throw Error(gone)
    // Two views of one Bot must never interleave a check with the other's write.
    const key = JSON.stringify([target.id, target.profile])
    const work = (this.writes.get(key) ?? Promise.resolve()).catch(() => {}).then(() => this.run(target, q))
    this.writes.set(key, work)
    try {
      return await work
    } finally {
      if (this.writes.get(key) === work) this.writes.delete(key)
    }
  }

  private async run(target: LinkedTarget, q: LinkedProfileRequest): Promise<LinkedProfileResult> {
    const { id, profile } = target
    const { client, check: held, close } = this.open(id)
    const check = () => {
      held()
      if (!this.includes(target)) throw Error(gone)
    }
    try {
      const find = async () => {
        const matches = (await client.roster()).filter(
          (bot) => bot.id === profile && !bot.members && !bot.hidden,
        )
        check()
        if (matches.length !== 1) throw Error(gone)
        return matches[0]
      }
      const bot = await find()
      const access = this.access(client, id, profile)
      if (q.action === 'read') return { info: await this.info(client, bot, access) }
      if (q.action !== 'face' && !access.writable) throw Error(readOnly)
      const save = async (fresh: Bot): Promise<LinkedProfileResult> => {
        check()
        this.saved(target, { name: fresh.name, face: linkedFace(fresh, profile) })
        return { info: await this.info(client, fresh, access) }
      }
      // A gateway can acknowledge a write before its list shows it. Only the read is repeated.
      const confirmed = async (matches: (bot: Bot) => boolean | Promise<boolean>) => {
        for (const pause of [0, 80, 180, 350, 650]) {
          if (pause) await this.wait(pause)
          const fresh = await find().catch((error) => {
            if (error instanceof Error && error.message === gone && !this.includes(target)) throw error
          })
          if (fresh && (await matches(fresh))) return save(fresh)
        }
        throw Error(unconfirmed)
      }

      if (q.action === 'save') {
        const { name, description, emoji } = await this.identity(client, bot)
        const opened = record(q.opened)
        const next = record(q.changes)
        const claw = client.engine === 'openclaw'
        const title = next.name === undefined ? undefined : string(next.name).trim()
        const about = next.description === undefined ? undefined : next.description
        const mark = next.emoji === undefined ? undefined : string(next.emoji).trim()
        if (title !== undefined && (!title || !words(title, claw ? 64 : 80)))
          throw Error('Use a bot name between 1 and ' + (claw ? 64 : 80) + ' characters.')
        if (
          (about !== undefined && (claw || !words(about, 1000))) ||
          (mark !== undefined && (!claw || !mark || !words(mark, 32)))
        )
          throw Error(rejected)
        if (title === undefined && about === undefined && mark === undefined) throw Error(rejected)
        if (
          (title !== undefined && opened.name !== name) ||
          (about !== undefined && opened.description !== description) ||
          (mark !== undefined && opened.emoji !== emoji)
        )
          throw Error(changed)
        if (client.engine === 'openclaw') {
          const reply = await client.wire(profile).request(
            'agents.update',
            {
              agentId: profile,
              ...(title !== undefined ? { name: title } : {}),
              ...(mark !== undefined ? { emoji: mark } : {}),
            },
            20000,
          )
          if (reply.ok === false || (reply.agentId !== undefined && reply.agentId !== profile))
            throw Error(rejected)
          client.wire(profile).changedAgent?.()
        } else {
          await client.edit({
            profile,
            changes: {
              ...(title !== undefined ? { name: title } : {}),
              ...(about !== undefined ? { description: about as string } : {}),
            },
          })
        }
        return await confirmed(async (fresh) => {
          const now = await this.identity(client, fresh)
          return (
            (title === undefined || now.name === title) &&
            (mark === undefined || now.emoji === mark) &&
            (about === undefined || now.description === (about as string).trim())
          )
        })
      }

      if (q.action === 'face') {
        const head = q.head === null ? null : parseHead(q.head)
        if (head === undefined || (q.head !== null && !head)) throw Error('Choose a face for this Bot.')
        const info = await this.info(client, bot, access)
        if (!info.drawing) throw Error(readOnly)
        if (q.headRevision !== info.headRevision || q.avatar !== info.avatar) throw Error(changed)
        const changes: BotEdit = {
          head,
          headRevision: info.headRevision,
          ...(typeof q.color === 'string' ? { color: q.color } : {}),
          // Hermes replaces its own picture with the drawing. OpenClaw needs to be asked.
          ...(client.engine === 'openclaw' && bot.photo ? { photoData: null } : {}),
        }
        const drawn = await client.edit({ profile, changes })
        // A real photo still in front of the drawing means nothing changed on show.
        if (drawn.pendingSave && info.photo) throw Error(rejected)
        return await save(drawn)
      }

      if (q.action === 'models') return { models: await this.models(client, bot, access.models) }
      if (q.action === 'model') {
        const { provider, model, providers } = await this.models(client, bot, access.models)
        const opened = record(q.opened)
        if (opened.provider !== provider || opened.model !== model) throw Error(changed)
        if (!providers.some((p) => p.slug === q.provider && p.models.includes(q.model)))
          throw Error('Choose an available model.')
        if (client.engine === 'openclaw') {
          if (q.confirm !== true)
            return {
              warning:
                'Change the shared default for @' + profile + '. Existing chat overrides will stay in place.',
            }
          const catalog = (await client.rpc(
            profile,
            'model.options',
            options,
          )) as import('../vendor/hermes/gateway-contract.generated').ModelOptionsResult
          const choice = modelSelection(catalog, q.model, q.provider)
          check()
          const reply = await client
            .wire(profile)
            .request('agents.update', { agentId: profile, model: choice.model }, 20000)
          if (reply.ok === false || (reply.agentId !== undefined && reply.agentId !== profile))
            throw Error(rejected)
          client.wire(profile).changedAgent?.()
          return await confirmed(
            (fresh) => fresh.model === q.model && (fresh.provider || 'openclaw') === q.provider,
          )
        }
        const reply = await client.configure({
          profile,
          changes: { provider: q.provider, model: q.model, confirm_expensive_model: q.confirm === true },
        })
        if (reply.confirm_required)
          return { warning: reply.confirm_message || 'Hermes requires confirmation for this model.' }
        if (!reply.ok || !reply.applied?.model) throw Error(rejected)
        return await save({ ...(await find()), provider: q.provider, model: q.model })
      }

      if (!access.instructions) throw Error(readOnly)
      if (q.action === 'instructions') return { instructions: (await this.document(client, profile)).text }
      if (
        q.action !== 'saveInstructions' ||
        typeof q.original !== 'string' ||
        typeof q.text !== 'string' ||
        q.text.length > maxInstructions[client.engine]
      )
        throw Error('These instructions are too long to save from here.')
      const current = await this.document(client, profile)
      if (current.text !== q.original) throw Error(changed)
      check()
      if (client.engine === 'hermes')
        await client.configure({ profile, expectedSoul: q.original, changes: { soul: q.text } })
      else
        await client
          .wire(profile)
          .request(
            'agents.files.set',
            { agentId: profile, name: soul, content: q.text, ...current.version },
            20000,
          )
      check()
      const after = await this.document(client, profile)
      if (after.text !== q.text) throw Error(unconfirmed)
      return { instructions: after.text }
    } finally {
      close()
    }
  }

  private access(client: ProfileSource, id: string, profile: string) {
    const open = !this.readOnly(id)
    const writable = open && (client.engine === 'hermes' || client.managed())
    if (!writable || client.engine === 'hermes')
      return { open, writable, models: writable, instructions: writable }
    const wire = client.wire(profile)
    return {
      open,
      writable,
      models: wire.supports('models.list') && wire.allows('read', 'models.list'),
      instructions:
        wire.supports('agents.files.get') &&
        wire.supports('agents.files.set') &&
        wire.allows('read', 'agents.files.get') &&
        wire.allows('admin', 'agents.files.set'),
    }
  }

  private async identity(client: ProfileSource, bot: Bot) {
    if (client.engine === 'hermes') return { name: bot.name, description: bot.description, emoji: '' }
    const { agents } = record(await client.wire(bot.id).request('agents.list', {}))
    const agent = (Array.isArray(agents) ? agents : []).map(record).find((row) => row.id === bot.id)
    return {
      name: bot.name,
      description: '',
      emoji: string(record(agent?.identity).emoji) || string(agent?.emoji),
    }
  }

  private async info(
    client: ProfileSource,
    bot: Bot,
    access: ReturnType<LinkedProfiles['access']>,
  ): Promise<LinkedInfo> {
    const { open, ...can } = access
    let photo = !!(bot.photo || bot.hasAvatar)
    if (photo) {
      // HQ keeps a small copy of the drawing as the picture. Only a real photo is worth a warning.
      const asset = record(await client.rpc(bot.id, 'profiles.get_asset', { name: bot.id, asset: 'avatar' }))
      photo = asset.found !== false && !isHeadMirror(string(asset.data))
    }
    return {
      ...(await this.identity(client, bot)),
      model: bot.model || '',
      provider: bot.provider || '',
      openClaw: client.engine === 'openclaw',
      ...can,
      drawing: can.writable || (open && client.engine === 'openclaw' && !bot.photo),
      face: linkedFace(bot, bot.id),
      usesDefaultFace: !!bot.usesDefaultFace,
      headRevision: bot.headRevision ?? 0,
      photo,
      ...(bot.avatarRevision ? { avatar: bot.avatarRevision } : {}),
    }
  }

  private async models(client: ProfileSource, bot: Bot, allowed: boolean): Promise<LinkedModels> {
    if (!allowed) throw Error(readOnly)
    const result = record(await client.rpc(bot.id, 'model.options', options))
    const providers = (Array.isArray(result.providers) ? result.providers : []).map(record).flatMap((row) => {
      const slug = string(row.slug)
      const unavailable = new Set(Array.isArray(row.unavailable_models) ? row.unavailable_models : [])
      const models = [...new Set(Array.isArray(row.models) ? row.models : [])].filter(
        (model): model is string => typeof model === 'string' && !!model.trim() && !unavailable.has(model),
      )
      return slug && models.length && row.authenticated !== false
        ? [{ slug, name: string(row.name) || slug, models }]
        : []
    })
    return {
      provider: bot.provider || string(result.provider),
      model: bot.model || string(result.model),
      providers,
    }
  }

  private async document(client: ProfileSource, profile: string): Promise<{ text: string; version: Fields }> {
    if (client.engine === 'hermes') {
      const row = record(await client.rpc(profile, 'profiles.describe', { name: profile, refresh: true }))
      if (row.name !== profile) throw Error(changed)
      return { text: string(row.soul), version: {} }
    }
    const reply = record(
      await client.wire(profile).request('agents.files.get', { agentId: profile, name: soul }),
    )
    const file = record(reply.file ?? reply)
    if (
      (reply.agentId !== undefined && reply.agentId !== profile) ||
      (file.name !== undefined && file.name !== soul) ||
      (typeof file.content !== 'string' && file.missing !== true)
    )
      throw Error(changed)
    const text = string(file.content)
    // What HQ would hide or cut short must never be written back over the original.
    if (safe(text, maxInstructions.openclaw) !== text || file.truncated === true)
      throw Error('These instructions hold protected or very long text. Open full Bot Info to edit them.')
    const hash = string(file.hash)
    return {
      text,
      version: hash ? { expectedHash: hash } : file.missing === true ? { expectedMissing: true } : {},
    }
  }
}
const options = { picker_usage: false, include_unconfigured: false }
