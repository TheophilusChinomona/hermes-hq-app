import { randomBytes } from 'node:crypto'
import { handleIssue } from '../src/shared/botHandle'
import { HEAD_KEY, storedHead } from '../src/hq/heads/head'
import { SectionMemory } from './sectionMemory'
import {
  currentHome,
  fileSection,
  leavePinned,
  pinnedSectionId,
  shownSection,
} from '../src/shared/pinnedSection'
import { isHeadMirror, record, slug, string, toBot } from '../src/shared/identity'
import { shapes, type BotEdit, type Bot, type Ops } from '../src/shared/types'
import type * as W from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { validProfile } from './connection'
import type { GatewayHttp } from './gatewayHttp'

const hubKey = 'hermes-bots'
const localKey = 'hq-bot'
const faceConflict = 'Another device changed this Bot’s face. Reopen the editor to see the latest face.'

const shapeMap: Record<string, string> = {
  blob: 'circle',
  square: 'squircle',
  pill: 'pill',
  triangle: 'triangle',
  hexagon: 'hexagon',
  cloud: 'cloud',
  drop: 'drop',
}

function validPhoto(data: unknown): data is string {
  return (
    typeof data === 'string' &&
    data.length <= 2_666_690 &&
    /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(data) &&
    !isHeadMirror(data)
  )
}

export function editParams(
  row: W.CanonicalProfileRow,
  changes: BotEdit,
  createdAt?: number,
  sectionId?: string,
): W.ProfilesConfigureParams {
  const original = record(row.ui_meta?.[hubKey])
  const meta = { ...original }
  if (createdAt !== undefined) meta.created = createdAt
  const own = { ...record(row.ui_meta?.[localKey]) }
  const out: W.ProfilesConfigureParams = { name: row.name }
  const revision = row.ui_meta_revisions?.[HEAD_KEY] ?? 0
  const basic = changes.head == null ? changes.shape : undefined
  const writeHead =
    changes.head !== undefined || (basic != null && (revision > 0 || row.ui_meta?.[HEAD_KEY] != null))
  if (writeHead && changes.headRevision !== undefined && changes.headRevision !== revision)
    throw Error(faceConflict)
  if (changes.name != null) {
    const title = changes.name.trim()
    if (!title || title.length > 80) throw new Error('Use a bot name between 1 and 80 characters.')
    meta.title = title
  }
  if (changes.description != null) {
    out.description = changes.description.trim().slice(0, 1000)
    meta.description = out.description
  }
  if (changes.color != null) {
    if (!/^#[a-f0-9]{6}$/i.test(changes.color) && !/^hsl\(\d{1,3} \d{1,3}% \d{1,3}%\)$/.test(changes.color))
      throw new Error('Choose a bot color.')
    meta.custom = true
    meta.color = changes.color
  }
  if (basic != null) {
    if (!shapes.some((s) => s === basic)) throw new Error('Choose a bot shape.')
    meta.shape = shapeMap[basic] || 'blob'
    meta.custom = true
    if (!changes.preservePhoto) meta.imageKind = 'shape'
    own.shape = basic
    // A subsequent Reset Face on iOS must not resurrect this Mac choice.
    if (writeHead) own.shapeHeadRevision = revision + 1
  } else if (writeHead) {
    if (!changes.preservePhoto) meta.imageKind = 'shape'
    delete own.shape
    delete own.shapeHeadRevision
    if (changes.head === null) delete meta.shape
  }
  if (changes.photoData !== undefined) {
    if (changes.photoData !== null && !validPhoto(changes.photoData))
      throw new Error('Choose a smaller photo for this Bot.')
    meta.custom = true
    meta.imageKind = changes.photoData ? 'photo' : 'shape'
  }
  if (changes.section != null) {
    const name = changes.section.trim().slice(0, 60) || 'Unassigned'
    // No section is no record at all: iPhone would list a stored "Unassigned" as one more section.
    const now = shownSection(meta)
    if (changes.sectionFrom === undefined)
      fileSection(meta, name === 'Unassigned' ? undefined : { id: sectionId || slug(name) || name, name })
    // A Bot another device has moved on keeps its new section.
    else if (now?.name === changes.sectionFrom)
      fileSection(
        meta,
        name === 'Unassigned' ? undefined : { id: now.id || sectionId || slug(name) || name, name },
      )
  }
  if (changes.hidden != null) meta.hidden = !!changes.hidden
  if (changes.pinned != null) meta.pinned = !!changes.pinned
  if (changes.pinned != null) leavePinned(meta)
  if (changes.computerAlert != null) {
    if (typeof changes.computerAlert !== 'boolean') throw new Error('Choose whether this Bot alerts you.')
    // Reading the default never writes it. The older app reads the same flag as an opt-in.
    if ((meta.screenAutoOpen !== false) !== changes.computerAlert) meta.screenAutoOpen = changes.computerAlert
  }
  out.ui_meta = { [hubKey]: meta }
  if (basic || (writeHead && row.ui_meta?.[localKey] != null))
    out.ui_meta[localKey] = Object.keys(own).length ? own : null
  if (writeHead) out.ui_meta[HEAD_KEY] = changes.head == null ? null : storedHead(changes.head)
  if (row.ui_meta_revisions || writeHead)
    out.ui_meta_expected_revisions = Object.fromEntries(
      Object.keys(out.ui_meta).map((k) => [k, row.ui_meta_revisions?.[k] ?? 0]),
    )
  return out
}

// A multiplexed Hermes gateway may wait for its 30 s registry rescan after
// the directory moves. Allow one complete interval and time to mount the
// new profile. This backoff is for reads only, never a second write.
export const profileRescanDelays = [
  0, 250, 500, 1000, 1500, 2000, 3000, 4000, 5000, 5000, 5000, 5000, 5000,
] as const

export class Profiles {
  rows = new Map<string, W.CanonicalProfileRow>()
  // Recovery mode never grants a chat connection or fabricates gateway profile metadata.
  local = new Map<string, string>()
  known(name: string) {
    return this.rows.size ? this.rows.has(name) : this.local.has(name)
  }
  // iPhone sections have their own ids. A bot filed into one from here must join it, not a second one by name.
  private sectionIds = new Map<string, string>()
  sections = new SectionMemory()
  private noteSections(rows: W.CanonicalProfileRow[]) {
    for (const row of rows) {
      const { name, id: sectionId } = shownSection(record(row.ui_meta?.[hubKey])) ?? {}
      if (!name || !sectionId) continue
      // A renamed section keeps its id. Its old name is free for a new section.
      for (const [old, id] of this.sectionIds)
        if (id === sectionId && old !== name) this.sectionIds.delete(old)
      this.sectionIds.set(name, sectionId)
    }
  }
  private sectionId(name = '') {
    const known = this.sectionIds.get(name)
    if (known || !name) return known
    // A renamed section can still hold the id this name would make. A second section needs an id of its own.
    const id = slug(name) || name
    return [...this.sectionIds.values()].includes(id) || id === pinnedSectionId
      ? `sec-${Date.now().toString(36)}-${randomBytes(3).toString('hex').slice(0, 5)}`
      : undefined
  }
  constructor(
    private primary: () => GatewayClient,
    private settle: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    /** Called before each roster read. What it returns gets every name, only when the whole list was readable. */
    private listing?: () => ((names: string[]) => void) | undefined,
  ) {}
  private async read() {
    return this.valid(await this.readAll())
  }
  private async readAll() {
    const result = await this.primary().request<W.CanonicalProfilesResult>('profiles.list', {
      include_sessions: true,
    })
    if (!Array.isArray(result.profiles) || !result.profiles.length)
      throw new Error('Hermes returned no profiles.')
    return result.profiles
  }
  private valid(all: W.CanonicalProfileRow[]) {
    const listed = all.filter((p) => validProfile(p.name))
    const names = new Map(
      listed.flatMap((row): [string, string][] => {
        const meta = record(row.ui_meta?.[hubKey])
        const section = meta.sectionId === pinnedSectionId ? undefined : shownSection(meta)
        return section?.id ? [[section.id, section.name]] : []
      }),
    )
    this.sections.note(new Map(listed.map((row) => [row.name, record(row.ui_meta?.[hubKey])])))
    const rows = listed.map((row) => {
      const meta = record(row.ui_meta?.[hubKey]),
        current = this.sections.current(currentHome(meta, names))
      return current === meta ? row : { ...row, ui_meta: { ...row.ui_meta, [hubKey]: current } }
    })
    this.noteSections(rows)
    return rows
  }
  async list() {
    const listed = this.listing?.()
    const all = await this.readAll()
    const rows = this.valid(all)
    if (all.every((p) => typeof p.name === 'string' && validProfile(p.name)))
      listed?.(rows.map((p) => p.name))
    this.rows = new Map(rows.map((row) => [row.name, row]))
    this.local.clear()
    const order = record(record(this.rows.get('default')?.ui_meta?.['hermes-hq-sync.bots']).data)
    const keys = (field: string) =>
      Array.isArray(order[field]) ? order[field].map((v: unknown) => String(v).replace(/^bot:/, '')) : []
    const rank = (b: Bot) => {
      if (b.id === 'default') return -1
      const pos = keys(b.pinned ? 'pinOrder' : 'rowOrder').indexOf(b.id)
      return pos < 0 ? Number.MAX_SAFE_INTEGER : pos
    }
    return rows.map(toBot).sort((a, b) => rank(a) - rank(b))
  }
  async configure({ profile, changes, expectedSoul }: Ops['configure'][0]) {
    const opened = this.rows.get(profile)
    if (!opened) throw new Error('Unknown profile')
    const client = this.primary()
    const {
      model,
      provider,
      soul,
      enabled_toolsets,
      disabled_skills,
      enabled_mcp_servers,
      confirm_expensive_model,
    } = changes
    if (soul !== undefined && soul !== null) {
      if (typeof soul !== 'string' || typeof expectedSoul !== 'string')
        throw new Error('Reload this Bot’s current instructions first.')
      const before = await client.request<W.ProfilesDescribeResult>('profiles.describe', {
        name: profile,
      })
      if (
        before.name !== profile ||
        this.primary() !== client ||
        this.rows.get(profile)?.path !== opened.path ||
        !this.rows.has(profile)
      )
        throw new Error('This Bot changed. Reload the saved instructions before editing.')
      if ((before.soul ?? '') !== expectedSoul)
        throw new Error('Another client changed the instructions. Reload the saved version before editing.')
    }
    const result = await client.request<W.ProfilesConfigureResult>('profiles.configure', {
      name: profile,
      model,
      provider,
      soul,
      enabled_toolsets,
      disabled_skills,
      enabled_mcp_servers,
      confirm_expensive_model,
    })
    if (!result.ok && !result.confirm_required) throw new Error('Hermes could not save these settings.')
    if (soul != null && !result.applied.soul) throw new Error('Hermes did not save the instructions.')
    return result
  }
  async edit({ profile, changes }: Ops['edit'][0], createdAt?: number) {
    // Pin the version the editor opened, including a missing (revision 0)
    // record. Retrying a concurrent pin or rename mustn't advance this guard.
    const opened = this.rows.get(profile)
    let headRevision = changes.headRevision ?? (opened && (opened.ui_meta_revisions?.[HEAD_KEY] ?? 0))
    for (let attempt = 0; attempt < 2; attempt++) {
      const row = (await this.read()).find((r) => r.name === profile)
      if (!row) throw new Error('This bot is no longer available.')
      headRevision ??= row.ui_meta_revisions?.[HEAD_KEY] ?? 0
      if (changes.preservePhoto && row.has_avatar && record(row.ui_meta?.[hubKey]).imageKind !== 'photo') {
        // A color may be saved before the renderer finishes loading the picture.
        // Preserve the asset even if this read fails, but never label a generated
        // face thumbnail as a photo for older clients. No thumbnail is uploaded.
        const asset = await this.primary()
          .request<{ found: boolean; data?: string }>('profiles.get_asset', {
            name: profile,
            asset: 'avatar',
          })
          .catch(() => undefined)
        if (asset?.found && validPhoto(asset.data))
          row.ui_meta = { ...row.ui_meta, [hubKey]: { ...record(row.ui_meta?.[hubKey]), imageKind: 'photo' } }
      }
      const params = editParams(
        row,
        { ...changes, headRevision },
        createdAt,
        this.sectionId(changes.section?.trim().slice(0, 60)),
      )
      const result = await this.primary().request<W.ProfilesConfigureResult>('profiles.configure', {
        ...params,
      })
      if (result.applied?.ui_meta_conflicts?.[HEAD_KEY]) throw Error(faceConflict)
      if (result.applied?.ui_meta_conflicts) continue
      if (
        !result.applied?.ui_meta ||
        (changes.description !== undefined && result.applied.description === false)
      )
        throw new Error('The bot profile was not fully saved. Refresh and try again.')
      const saved = {
        ...row,
        description: params.description ?? row.description,
        ui_meta_revisions: result.applied.ui_meta_revisions
          ? { ...row.ui_meta_revisions, ...result.applied.ui_meta_revisions }
          : row.ui_meta_revisions,
        ui_meta: { ...row.ui_meta, ...params.ui_meta },
      }
      // iOS uses the actual asset, even for an unmarked photo. Choosing a
      // different face replaces it only after the guarded write succeeds.
      const photo =
        !changes.preservePhoto &&
        changes.photoData === undefined &&
        row.has_avatar &&
        (changes.head !== undefined || changes.shape !== undefined)
          ? null
          : changes.photoData
      this.rows.set(profile, saved)
      if (changes.section !== undefined)
        this.sections.moved(
          profile,
          string(record(row.ui_meta?.[hubKey]).sectionId),
          shownSection(record(saved.ui_meta?.[hubKey]))?.id ?? '',
        )
      if (photo !== undefined && (photo !== null || row.has_avatar)) {
        try {
          return await this.photo({ profile, data: photo })
        } catch {
          return { ...toBot(saved), image: photo || undefined, pendingSave: 'photo' as const }
        }
      }
      return toBot(saved)
    }
    throw new Error('Another HQ device edited this bot. Reopen it and try again.')
  }
  async photo({ profile, data }: Ops['photo'][0]) {
    const row = this.rows.get(profile)
    if (!row) throw Error('Reopen the Bot before changing its picture.')
    editParams(row, { photoData: data })
    const result = await this.primary().request<W.ProfilesSetAssetResult>('profiles.set_asset', {
      name: profile,
      asset: 'avatar',
      ...(data ? { data } : { clear: true }),
    })
    if (!result.ok) throw Error('Couldn’t save the picture. Retry the photo.')
    const saved = { ...row, has_avatar: !!data }
    this.rows.set(profile, saved)
    return { ...toBot(saved), image: data || undefined }
  }
  async canRemove({ profile, confirmation, displayName }: Ops['deleteBot'][0], next?: string) {
    const before = this.rows.get(profile)
    if (
      !before ||
      profile.toLowerCase() === 'default' ||
      before.is_default ||
      profile !== confirmation ||
      !validProfile(profile) ||
      displayName !== toBot(before).name
    )
      throw Error('Confirm an eligible Bot by its handle.')
    const fresh = await this.read()
    if (next !== undefined) {
      const issue = handleIssue(
        next,
        fresh.map((r) => r.name),
      )
      if (issue) throw Error(issue)
    }
    const now = fresh.find((row) => row.name === profile)
    if (!now) return false
    if (
      now.is_default ||
      now.path !== before.path ||
      toBot(now).name !== displayName ||
      (before.ui_meta_revisions?.[hubKey] !== undefined
        ? before.ui_meta_revisions[hubKey] !== now.ui_meta_revisions?.[hubKey]
        : JSON.stringify(before.ui_meta?.[hubKey] ?? {}) !== JSON.stringify(now.ui_meta?.[hubKey] ?? {}))
    )
      throw Error('This Bot changed. Refresh and confirm again.')
    if (record(now.canonical_session).running || record(now.worker_session).running)
      throw Error(
        next
          ? 'Stop the running chat before changing this handle.'
          : 'Stop the running chat before deleting this Bot.',
      )
    if (next) {
      // A first conversation may have been created since the sidebar
      // loaded. Verify the rename against the fresh preflight identity.
      const previous = before.canonical_session?.resolved_id || before.canonical_session?.id
      const current = now.canonical_session?.resolved_id || now.canonical_session?.id
      if (this.rows.get(profile) !== before || (previous && previous !== current))
        throw Error('This Bot changed. Refresh and confirm again.')
      this.rows.set(profile, now)
    }
    return true
  }
  async changeHandle(q: Ops['changeBotHandle'][0], service: GatewayHttp) {
    const { profile, next } = q
    if (typeof next !== 'string' || !next || !(await this.canRemove(q, next)))
      throw Error('Choose an available Bot and a new handle.')
    const source = this.rows.get(profile)!
    const receipt = await service({
      profile,
      purpose: 'native-profile-registry',
      method: 'PATCH',
      timeout: 60000,
      path: '/api/profiles/' + encodeURIComponent(profile),
      body: { new_name: next },
    })
    const uncertain =
      'Could not confirm the new handle. Refresh Bots and check both handles before trying again.'
    if (receipt.ok !== true || receipt.name !== next) throw Error(uncertain)
    // A change of identity is never inferred from a missing profile or a
    // similar display name. Require both the receipt and a fresh roster.
    // A multiplexed host can report both handles during its registry
    // rescan. Only retry the read. One confirmation permits one PATCH.
    const session = (r: W.CanonicalProfileRow) => r.canonical_session?.resolved_id || r.canonical_session?.id
    let row: W.CanonicalProfileRow | undefined
    for (const ms of profileRescanDelays) {
      if (ms) await this.settle(ms)
      const rows = await this.read().catch(() => {
        throw Error(uncertain)
      })
      const found = rows.filter((r) => r.name === next)
      const candidate = found[0]
      if (
        found.length > 1 ||
        candidate?.is_default ||
        (receipt.path && candidate?.path && receipt.path !== candidate.path)
      )
        throw Error(uncertain)
      if (!candidate || rows.some((r) => r.name === profile)) continue
      if (session(source) && !session(candidate)) continue
      if (session(source) && session(candidate) !== session(source)) throw Error(uncertain)
      row = candidate
      break
    }
    if (!row) throw Error(uncertain)
    this.rows.set(next, row)
    return toBot(row)
  }
  async create({
    id,
    name,
    description,
    shape,
    color,
    section,
    photoData,
    cloneFrom,
    head,
  }: Ops['create'][0]): Promise<Bot> {
    const current = cloneFrom ? await this.read() : [...this.rows.values()]
    const issue = handleIssue(
      id,
      current.map((r) => r.name),
    )
    if (issue) throw Error(issue)
    const source = cloneFrom && current.find((row) => row.name === cloneFrom)
    if (cloneFrom && !source) throw Error('The source Bot is unavailable.')
    if (source && head === undefined) head = toBot(source).head
    if (source && photoData === undefined && source.has_avatar) {
      try {
        const avatar = await this.primary().request<{ found: boolean; data?: string }>('profiles.get_asset', {
          name: source.name,
          asset: 'avatar',
        })
        if (avatar.found && validPhoto(avatar.data)) photoData = avatar.data
      } catch {
        /* Never block duplication on an unavailable portrait. */
      }
    }
    const changes = { name, description, shape, color, section, photoData, head }
    // Reject malformed appearance data before creating a new profile.
    const validated = editParams({ name: id, path: '' }, changes)
    const result = await this.primary().request<W.ProfilesCreateResult>(
      'profiles.create',
      {
        name: id,
        description: description?.trim().slice(0, 1000),
        ...(source ? { clone_from: source.name } : {}),
        no_alias: true,
        clone_channels: false,
        share_auth: true,
      },
      210000,
    )
    if (result.ok === false || result.name !== id) throw new Error('Could not create this Hermes profile.')
    // Match the mobile roster timestamp, including when the source of a clone was made much earlier.
    const createdAt = Date.now()
    try {
      return await this.edit({ profile: result.name, changes }, createdAt)
    } catch {
      // Preserve the exact new identity. A retry must never create a second Bot.
      const bot = toBot({ name: id, path: result.path, description, ui_meta: validated.ui_meta })
      return { ...bot, createdAt, image: photoData || undefined, pendingSave: 'appearance' }
    }
  }
}
