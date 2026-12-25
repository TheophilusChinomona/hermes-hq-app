import { randomBytes, randomUUID } from 'node:crypto'
import { SealedFile, type VaultCipher } from './continuity'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import type { ConnectPlugin } from './pluginSocket'
import { ShellLink } from './shellLink'
import type { ShellMachines } from './shellMachines'
import {
  faces,
  maxKeys,
  maxShells,
  shellAddOn,
  shellFailure,
  shellRoute,
  validSize,
  type Face,
  type ShellEvent,
  type ShellRequest,
  type ShellTab,
  type ShellView,
} from '../src/shared/shells'

type Settings = {
  owner: string
  allowed: boolean
  requireUnlock: boolean
  size: number
  face: Face
  tabs: SavedTab[]
  selected?: string
}
// machine: another saved gateway, with the sign-in the tab was opened with.
type SavedTab = Omit<ShellTab, 'machine'> & { session: string; machine?: { id: string; owner: string } }
type Context = {
  owner: string
  computer: () => string
  foreground: () => boolean
  confirm: (action: 'allow' | 'disable' | 'forget') => boolean
  unlock: () => Promise<void>
  settle?: () => Promise<void>
}
export type ShellConsent = { allowed: boolean; requireUnlock: boolean; allow: () => void }
const blank = (owner: string): Settings => ({
  owner,
  allowed: false,
  requireUnlock: true,
  size: 14,
  face: 'SF Mono',
  tabs: [],
})
/** Terminal's permission for a gateway that has no window open. */
export function shellConsent(root: string, cipher: VaultCipher, owner: string): ShellConsent {
  const file = new SealedFile<Settings>(root, cipher, 'terminal-sessions')
  const saved = file.read()
  const settings = saved?.owner === owner ? saved : blank(owner)
  return {
    allowed: settings.allowed,
    requireUnlock: settings.requireUnlock,
    allow: () => file.save({ ...settings, allowed: true }),
  }
}
type Active = { page: string; links: Map<string, ShellLink> }
const message = 'Open Terminal again to continue.'
const unavailable = '%@ is asleep, signed out or read-only now.'
const addOnThere =
  'The Terminal needs version 0.9.25 or later of the HQ add-on on %@. Switch to that gateway, then check HQ add-on updates in Settings.'
const newTab = (settings: Settings) => {
  if (settings.tabs.length >= maxShells) throw Error('End a shell before opening another.')
  const names = new Set(settings.tabs.map((t) => t.name))
  let i = 1
  while (names.has('Shell ' + i)) i++
  const tab: SavedTab = { name: 'Shell ' + i, key: randomUUID(), session: randomBytes(16).toString('hex') }
  settings.tabs.push(tab)
  settings.selected = tab.key
  return tab
}
export class Shells {
  private file: SealedFile<Settings>
  private settings?: Settings
  private active?: Active
  private pending?: string
  // The device was unlocked since this page opened.
  private unlocked = false
  // A prompt about another machine is on screen, so losing focus is expected.
  private asking = false
  private reached = new Set<string>()
  private shown = ''
  constructor(
    root: string,
    cipher: VaultCipher,
    private service: GatewayHttp,
    private dial: ConnectPlugin,
    private emit: (e: ShellEvent) => void,
    private auth: Context,
    private machines?: ShellMachines,
  ) {
    this.file = new SealedFile(root, cipher, 'terminal-sessions')
  }
  private load() {
    if (this.settings) return this.settings
    const saved = this.file.read()
    return (this.settings = saved?.owner === this.auth.owner ? saved : blank(this.auth.owner))
  }
  private save(settings: Settings) {
    this.file.save(settings)
    this.settings = settings
    return this.view()
  }
  private view(): ShellView {
    const view = this.current()
    this.shown = JSON.stringify(view)
    return view
  }
  private current(): ShellView {
    const { allowed, requireUnlock, size, face, tabs, selected } = this.load()
    const machines = this.active && this.machines?.list()
    return {
      computer: this.auth.computer(),
      allowed,
      requireUnlock,
      size,
      face,
      open: !!this.active,
      ...(machines?.length ? { machines } : {}),
      ...(this.active
        ? {
            tabs: tabs.map(({ key, name, machine }) => ({
              key,
              name,
              ...(machine ? { machine: this.machines?.name(machine.id) || 'Gateway' } : {}),
            })),
            selected,
          }
        : { tabs: [] }),
    }
  }
  // An OS authentication prompt may briefly take focus while opening.
  blur() {
    if (this.active && !this.asking) this.lock()
  }
  lock(page?: string) {
    if (!page || page === this.pending) this.pending = undefined
    const current = this.active
    if (!current || (page && current.page !== page)) return
    this.active = undefined
    this.unlocked = false
    for (const link of current.links.values()) link.detach()
    this.settle()
    this.emit({ kind: 'shells', type: 'lock', page: current.page })
  }
  private checkFront() {
    if (!this.auth.foreground()) {
      this.lock()
      throw Error('Return to this window to open Terminal.')
    }
  }
  get consent(): ShellConsent {
    const { allowed, requireUnlock } = this.load()
    return {
      allowed,
      requireUnlock,
      allow: () => {
        this.save({ ...this.load(), allowed: true })
      },
    }
  }
  uses(machine: string) {
    return this.reached.has(machine)
  }
  // Let go of gateways that no open tab reaches.
  private settle() {
    const tabs = this.settings?.tabs ?? []
    const used = new Set(tabs.filter((t) => this.active?.links.has(t.key)).map((t) => t.machine?.id))
    for (const id of this.reached)
      if (!used.has(id)) {
        this.reached.delete(id)
        this.machines?.release(id)
      }
  }
  // A gateway that was removed, or signed in to by someone else, takes its tabs with it.
  private prune() {
    const settings = this.load()
    let tabs: SavedTab[]
    try {
      tabs = settings.tabs.filter((t) => !t.machine || this.machines?.owner(t.machine.id) === t.machine.owner)
    } catch {
      return
    } // The saved gateways can't be read now, so nothing says these are gone.
    if (tabs.length === settings.tabs.length) return
    for (const t of settings.tabs)
      if (!tabs.includes(t)) {
        this.active?.links.get(t.key)?.detach()
        this.active?.links.delete(t.key)
      }
    this.save({
      ...settings,
      tabs,
      selected: tabs.some((t) => t.key === settings.selected) ? settings.selected : tabs.at(-1)?.key,
    })
  }
  /** A saved gateway was added, renamed, removed, locked or lost its Terminal permission. */
  machinesChanged() {
    const window = this.active
    if (!window || !this.machines) return
    try {
      const shown = this.shown
      this.prune()
      const open = new Set(this.machines.list().map((m) => m.id))
      for (const t of this.load().tabs) {
        const link = window.links.get(t.key)
        if (!link || !t.machine || (open.has(t.machine.id) && this.machines.consent(t.machine.id).allowed))
          continue
        link.detach()
        window.links.delete(t.key)
        this.emit({
          kind: 'shells',
          type: 'status',
          page: window.page,
          key: t.key,
          phase: 'stopped',
          message: unavailable,
        })
      }
      this.settle()
      this.view()
      if (this.shown !== shown) this.emit({ kind: 'shells', type: 'changed', page: window.page })
    } catch {
      this.lock()
    }
  }
  private async addOn(window: Active, id: string) {
    const { machines } = this
    if (!machines?.list().some((m) => m.id === id)) throw Error('Choose a signed-in gateway.')
    if (this.load().tabs.length >= maxShells) throw Error('End a shell before opening another.')
    if (this.asking) throw Error('Finish unlocking Terminal first.')
    this.asking = true
    try {
      if (!machines.consent(id).allowed) {
        const agreed = machines.confirm(id)
        await this.auth.settle?.()
        if (!agreed) return this.view()
        machines.consent(id).allow()
      }
      if (machines.consent(id).requireUnlock && !this.unlocked) {
        await this.auth.unlock()
        this.unlocked = true
      }
    } finally {
      this.asking = false
      if (!this.auth.foreground()) this.lock()
    }
    if (this.active !== window) throw Error(message)
    const owner = machines.owner(id)
    if (!owner || !machines.list().some((m) => m.id === id)) throw Error('Choose a signed-in gateway.')
    const next = structuredClone(this.load())
    newTab(next).machine = { id, owner }
    return this.save(next)
  }
  // Why another gateway's shell can't start, asked before its socket opens.
  private async refused(id: string) {
    const { machines } = this
    try {
      if (!machines?.list().some((m) => m.id === id)) return unavailable
      const { allowed, requireUnlock } = machines.consent(id)
      if (!allowed || (requireUnlock && !this.unlocked))
        return 'Open a new tab on %@ to allow Terminal there again.'
      await this.available(() => machines.status(id), addOnThere)
    } catch (e) {
      return e instanceof Error ? e.message : unavailable
    }
  }
  private async available(
    read: () => Promise<Record<string, unknown>> = () =>
      this.service({ profile: 'default', path: shellRoute.replace(/terminal$/, 'status'), timeout: 12_000 }),
    update = shellAddOn,
  ) {
    let status
    try {
      status = await read()
    } catch (err) {
      if (err instanceof GatewayHttpError && err.status === 404) throw Error(update)
      if (err instanceof GatewayHttpError && [401, 403].includes(err.status)) throw err
      // A relay may not expose the status endpoint. The ticketed socket also
      // reports availability and enforces the computer's own access policy.
      return
    }
    if (typeof status.terminal !== 'boolean') throw Error(shellAddOn)
    if (!status.terminal) throw Error(shellFailure(4501))
    if (status.terminalOff === true) throw Error(shellFailure(4403))
  }
  async command(q: ShellRequest): Promise<ShellView | undefined> {
    if (q.action === 'close') {
      if (typeof q.page === 'string' && q.page) this.lock(q.page)
      return
    }
    if (q.action === 'inspect') return this.view()
    this.checkFront()
    if (q.action === 'forget') {
      if (!this.auth.confirm('forget')) return this.view()
      this.lock()
      this.file.clear()
      this.settings = undefined
      this.machines?.changed()
      return this.view()
    }
    if (q.action === 'open') this.prune()
    const settings = this.load()
    if (q.action === 'allow') {
      if (settings.allowed || !this.auth.confirm('allow')) return this.view()
      return this.save({ ...settings, allowed: true })
    }
    if (!settings.allowed) throw Error('Enable Terminal on this computer first.')
    if (q.action === 'lock') {
      if (typeof q.enabled !== 'boolean' || q.enabled === settings.requireUnlock) return this.view()
      if (!q.enabled) {
        if (!this.active) await this.auth.unlock()
        if (this.load() !== settings) throw Error(message)
        this.checkFront()
        if (!this.auth.confirm('disable')) return this.view()
      }
      return this.save({ ...settings, requireUnlock: q.enabled })
    }
    if (!('page' in q) || typeof q.page !== 'string' || !/^[a-f0-9-]{36}$/.test(q.page)) throw Error(message)
    if (q.action === 'open') {
      if (this.pending) throw Error('Finish unlocking Terminal first.')
      this.lock()
      this.pending = q.page
      try {
        const guarded =
          settings.requireUnlock ||
          settings.tabs.some((t) => t.machine && this.machines?.consent(t.machine.id).requireUnlock)
        if (guarded) await this.auth.unlock()
        this.unlocked = guarded
        this.checkFront()
        if (this.pending !== q.page || this.load() !== settings) throw Error(message)
        // Without its own Terminal, this computer still opens the tabs on others.
        await this.available().catch((e) => {
          if (!settings.tabs.some((t) => t.machine)) throw e
        })
        this.checkFront()
        if (this.pending !== q.page || this.load() !== settings) throw Error(message)
        const fresh = q.fresh === true && settings.tabs.length < maxShells
        if (fresh || !settings.tabs.length) {
          const started = structuredClone(settings)
          newTab(started)
          this.save(started)
        }
        this.active = { page: q.page, links: new Map() }
        return { ...this.view(), ...(fresh ? { fresh } : {}) }
      } finally {
        if (this.pending === q.page) this.pending = undefined
      }
    }
    const window = this.active
    if (!window || window.page !== q.page) throw Error(message)
    if (q.action === 'font') {
      if (!faces.includes(q.face) || !Number.isInteger(q.size) || q.size < 8 || q.size > 32)
        throw Error('Choose a terminal font and size.')
      return this.save({ ...settings, face: q.face, size: q.size })
    }
    if (q.action === 'add') {
      const next = structuredClone(settings)
      newTab(next)
      return this.save(next)
    }
    if (q.action === 'addOn') return this.addOn(window, q.machine)
    if (!('key' in q)) throw Error(message)
    const key = q.key,
      tab = settings.tabs.find((t) => t.key === key)
    if (!tab) throw Error('This shell tab has closed.')
    const link = window.links.get(key)
    switch (q.action) {
      case 'select':
        return this.save({ ...settings, selected: key })
      case 'move': {
        const index = settings.tabs.indexOf(tab)
        if ((q.by !== 1 && q.by !== -1) || !settings.tabs[index + q.by])
          throw Error('Cannot move this shell further.')
        const tabs = settings.tabs.slice()
        tabs.splice(index + q.by, 0, ...tabs.splice(index, 1))
        return this.save({ ...settings, tabs })
      }
      case 'rename': {
        const name =
          typeof q.name === 'string'
            ? q.name
                .replace(/[\x00-\x1f\x7f]/g, ' ')
                .trim()
                .slice(0, 60)
            : ''
        if (!name) throw Error('Name this shell.')
        return this.save({ ...settings, tabs: settings.tabs.map((t) => (t === tab ? { ...tab, name } : t)) })
      }
      case 'remove':
      case 'end': {
        if (q.action === 'end') {
          if (!link) throw Error('Connect before ending this shell.')
          link.end()
        } else link?.detach()
        window.links.delete(key)
        this.settle()
        const tabs = settings.tabs.filter((t) => t !== tab)
        return this.save({
          ...settings,
          tabs,
          selected: settings.selected === key ? tabs.at(-1)?.key : settings.selected,
        })
      }
      case 'attach': {
        if (!validSize(q.size)) throw Error('Invalid window size.')
        link?.detach()
        const machine = tab.machine
        if (machine && !this.machines) throw Error(message)
        const current: ShellLink = new ShellLink(
          machine ? this.machines!.dial(machine.id) : this.dial,
          tab.session,
          { cols: q.size.cols, rows: q.size.rows },
          (phase, message, reset) =>
            this.emit({ kind: 'shells', type: 'status', page: q.page, key, phase, message, reset }),
          (data) => this.emit({ kind: 'shells', type: 'output', page: q.page, key, data }),
          () => this.active === window && window.links.get(key) === current,
        )
        window.links.set(key, current)
        if (!machine) {
          void current.start()
          return
        }
        this.reached.add(machine.id)
        this.emit({
          kind: 'shells',
          type: 'status',
          page: q.page,
          key,
          phase: 'connecting',
          message: 'Connecting…',
        })
        void this.refused(machine.id).then((problem) => {
          if (this.active !== window || window.links.get(key) !== current) return
          if (problem)
            this.emit({
              kind: 'shells',
              type: 'status',
              page: q.page,
              key,
              phase: 'stopped',
              message: problem,
            })
          else void current.start()
        })
        return
      }
      case 'resize':
        if (validSize(q.size)) link?.resize({ cols: q.size.cols, rows: q.size.rows })
        return
      case 'keys':
        if (
          !link ||
          !(q.bytes instanceof Uint8Array) ||
          q.bytes.length > maxKeys ||
          key !== settings.selected
        )
          throw Error('Choose a connected shell first.')
        link.keys(q.bytes)
        return
      case 'consumed':
        if (Number.isSafeInteger(q.bytes) && q.bytes > 0) link?.consume(q.bytes)
        return
      default:
        throw Error(message)
    }
  }
}
