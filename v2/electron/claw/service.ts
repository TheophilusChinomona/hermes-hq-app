import { botModel } from './agents'
import { randomUUID } from 'node:crypto'
import {
  clawTools,
  isClawTool,
  type ClawInput,
  type ClawResult,
  type ClawTool,
} from '../../src/shared/clawTools'
import { label, readFields, rows, safe, selected, type Values } from './fields'
import { controlUi, webBase } from './frames'
import { expired, Page, screen, type Screen, type HostOps, type ClawWire, type Edit } from './page'

type Route = Screen & { parent?: Route }
type OpenPage = { page: Page; route: Route; expires: number; depth: number }
type Pending = { page: string; op: Edit; values: Values; expires: number }
export type Screens = Record<ClawTool, Screen['draw']> & {
  sessionWorkspace: (p: Page, sessionKey?: string) => Promise<void>
}
export class ClawService {
  private pages = new Map<string, OpenPage>()
  private reviews = new Map<string, Pending>()
  private applying = new Set<string>()
  private pruning?: ReturnType<typeof setTimeout>
  private prune() {
    const now = Date.now()
    for (const { page, expires } of this.pages.values())
      if (expires <= now && !page.signal.aborted && !this.applying.has(page.wire.epoch)) {
        // Drop the controls and keep the place, so Refresh can draw it again.
        page.dispose()
        page.controls.clear()
        for (const [key, review] of this.reviews) if (review.page === page.id) this.reviews.delete(key)
      }
    for (const [key, r] of this.reviews) if (r.expires <= now) this.reviews.delete(key)
    if (!this.pruning && (this.pages.size || this.reviews.size)) {
      this.pruning = setTimeout(() => {
        this.pruning = undefined
        this.prune()
      }, 15000)
      this.pruning.unref()
    }
  }
  constructor(
    private screens: Screens,
    private wire: (profile: string) => ClawWire,
    private host: HostOps,
    private writable: () => boolean,
  ) {}
  // Use the same grants as the management pages, without opening a panel,
  // refreshing a checkout, or reading configuration and update history.
  async updateNotices(profile: string) {
    const page = new Page(profile, this.wire(profile), this.host, this.writable)
    try {
      const [status, list] = await Promise.all([
        page.optional('update.status', {}, 'admin').catch(() => undefined),
        page.optional('plugins.list').catch(() => undefined),
      ])
      if (!page.wire.valid()) throw Error(expired)
      const plugins = rows(list?.plugins ?? list?.items)
        .filter((item) => item.id && item.installed === true && item.updateAvailable === true)
        .map((item) => safe(label(item, 'name', 'id'), 100))
      return { gateway: !!status?.updateAvailable, plugins }
    } finally {
      page.dispose()
    }
  }
  private close(id: string) {
    this.pages.get(id)?.page.dispose()
    this.pages.delete(id)
    for (const [key, review] of this.reviews) if (review.page === id) this.reviews.delete(key)
  }
  closeLive(only?: string) {
    for (const [id, current] of this.pages)
      if (current.page.live && (only === undefined || id === only)) current.page.dispose()
  }
  async stream({ profile, page: id, input }: import('../../src/shared/clawLive').LiveInput) {
    const current = this.pages.get(id)
    if (
      !current ||
      current.page.profile !== profile ||
      !current.page.live ||
      current.page.signal.aborted ||
      !current.page.wire.valid() ||
      !this.writable() ||
      !current.page.wire.allows('admin', '') ||
      current.expires <= Date.now() ||
      !input ||
      typeof input !== 'object'
    )
      throw Error(expired)
    current.expires = Date.now() + 1800000
    await current.page.live.handle(input)
  }
  clear() {
    if (this.pruning) clearTimeout(this.pruning)
    this.pruning = undefined
    this.host.clear?.()
    for (const view of this.pages.values()) view.page.dispose()
    this.pages.clear()
    this.reviews.clear()
  }
  private async draw(
    profile: string,
    route: Route,
    depth: number,
    previous?: string,
    notice?: string,
  ): Promise<ClawResult> {
    const wire = this.wire(profile)
    const old = previous ? this.pages.get(previous) : undefined
    const page = new Page(
      profile,
      wire,
      this.host,
      this.writable,
      old?.route === route ? old.page.samples : undefined,
    )
    if (depth > 24) throw Error('Return to the main section before opening another detail.')
    try {
      await route.draw(page)
      if (!wire.valid() || (previous && !this.pages.has(previous))) throw Error(expired)
    } catch (e) {
      page.dispose()
      throw e
    }
    const id = page.id
    const groups = page.finish()
    if (previous) this.close(previous)
    if (this.pages.size >= 24) this.close(this.pages.keys().next().value!)
    this.pages.set(id, { page, route, depth, expires: Date.now() + 1800000 })
    page.observe(id)
    this.prune()
    const access = !this.writable()
      ? 'Read-only'
      : wire.allows('admin', '')
        ? 'Management access'
        : 'Chat access'
    return {
      panel: {
        id,
        title: safe(route.title),
        groups,
        live: page.live?.view,
        refreshAfter: page.refreshAfter,
        access,
        back: route.parent && safe(route.parent.title),
        notice: safe(notice, 6000),
      },
    }
  }
  async run(input: ClawInput): Promise<ClawResult> {
    const q = structuredClone(input)
    const { profile } = q
    this.prune()
    if (q.action === 'controlUi') {
      const wire = this.wire(profile)
      if (!this.host.gateway || !wire.valid()) throw Error(expired)
      const gateway = this.host.gateway()
      const target = new URL(controlUi(gateway, wire.controlUi))
      const baseOrigin = new URL(webBase(gateway)).origin
      if (target.origin !== baseOrigin) {
        if (!this.host.confirmExternal)
          throw Error('Confirm external gateway addresses before opening them.')
        const confirmed = await this.host.confirmExternal(target.href, target.host)
        if (!confirmed || !wire.valid()) return {}
      }
      await this.host.open(target.href)
      return {}
    }
    if (q.action === 'botModel') return this.draw(profile, screen('Default model', botModel), 0)
    if (q.action === 'page') {
      if (!isClawTool(q.section)) throw Error('Choose an OpenClaw section.')
      const root = screen(clawTools[q.section], this.screens[q.section])
      if (q.sessionKey !== undefined) {
        if (q.section !== 'sessionWorkspace' || typeof q.sessionKey !== 'string' || !q.sessionKey)
          throw Error(expired)
        return this.draw(
          profile,
          {
            ...screen('Session workspace', (p) => this.screens.sessionWorkspace(p, q.sessionKey)),
            parent: root,
          },
          1,
        )
      }
      return this.draw(profile, root, 0)
    }
    const current = this.pages.get(q.page)
    // Reading a place again uses the current connection. Controls and reviews stay bound to the one that drew them.
    const reading = q.action === 'refresh' || q.action === 'back' || q.action === 'close'
    if (!current || current.page.profile !== profile || (!reading && !current.page.wire.valid()))
      throw Error(expired)
    const { page, route, depth } = current
    if (q.action === 'stop') {
      if (this.applying.has(page.wire.epoch)) page.stopRequested = true
      return {}
    }
    if (q.action === 'close') {
      this.close(q.page)
      return {}
    }
    if (page.live) {
      if (q.action !== 'back') throw Error(expired)
      page.dispose()
    }
    if (q.action === 'refresh') return this.draw(profile, route, depth, q.page)
    if (q.action === 'back' && route.parent) return this.draw(profile, route.parent, depth - 1, q.page)
    if (q.action === 'visit' || q.action === 'review') {
      const command = page.controls.get(q.id)
      if (!command) throw Error(expired)
      const { op, view } = command
      const values = readFields(view.fields, q.values)
      if (q.action === 'visit' && op.kind === 'visit') {
        const next = op.next(values)
        return this.draw(profile, { ...next, parent: route }, depth + 1, q.page)
      }
      if (q.action !== 'review' || op.kind !== 'edit') throw Error(expired)
      page.assert(op.method, op.grant)
      op.validate?.(values)
      const token = randomUUID()
      for (const [key, v] of this.reviews) if (v.page === q.page) this.reviews.delete(key)
      this.reviews.set(token, { page: q.page, op, values, expires: Date.now() + 120000 })
      const items: [string, string][] = view.fields.map((f) => {
        const value = values[f.key]
        if (f.kind === 'checklist') {
          const indices = selected(f, value)
          return [
            f.label + ' · ' + indices.length,
            indices
              .map((i) => {
                const item = f.choices![i]
                return [item.group, item.label, item.detail].filter(Boolean).join(' · ')
              })
              .join('\n') || 'None',
          ]
        }
        return [
          f.label,
          !value
            ? 'Empty'
            : f.kind === 'secret' || f.private
              ? 'Provided privately'
              : f.kind === 'toggle'
                ? value === 'true'
                  ? 'On'
                  : 'Off'
                : safe(f.options?.find(([id]) => id === value)?.[1] ?? value, 160000),
        ]
      })
      if (op.summarize) items.push(...op.summarize(values))
      const sensitive = typeof op.sensitive === 'function' ? op.sensitive(values) : !!op.sensitive
      return {
        review: {
          token,
          heading: view.label,
          explanation: op.reason,
          items,
          stoppable: op.stoppable,
          sensitive,
          danger: !!op.danger,
        },
      }
    }
    if (q.action !== 'confirm' && q.action !== 'cancel') throw Error(expired)
    const review = this.reviews.get(q.token)
    if (!review || review.page !== q.page) throw Error(expired)
    this.reviews.delete(q.token)
    if (q.action === 'cancel') return {}
    const { op, values } = review
    page.assert(op.method, op.grant)
    if (this.applying.has(page.wire.epoch)) throw Error('Wait for the current OpenClaw change to finish.')
    page.stopRequested = false
    this.applying.add(page.wire.epoch)
    try {
      const sensitive = typeof op.sensitive === 'function' ? op.sensitive(values) : !!op.sensitive
      if (sensitive) await this.host.approve()
      if (this.pages.get(q.page) !== current || Date.now() > review.expires) throw Error(expired)
      page.assert(op.method, op.grant)
      const result = await op.complete(values)
      const { notice, next, replace } =
        typeof result === 'string' ? { notice: result, next: undefined, replace: false } : result
      if (!page.wire.valid() || this.pages.get(q.page) !== current)
        throw Error('OpenClaw received the request. Refresh to check its status.')
      const back = next === 'back' && route.parent
      const destination =
        back || (next && next !== 'back' ? { ...next, parent: replace ? route.parent : route } : route)
      try {
        return await this.draw(
          profile,
          destination,
          back ? depth - 1 : next && !replace ? depth + 1 : depth,
          q.page,
          notice,
        )
      } catch {
        this.close(q.page)
        return { notice: safe(notice) + ' Reopen this section to see the latest state.' }
      }
    } finally {
      this.applying.delete(page.wire.epoch)
    }
  }
}
