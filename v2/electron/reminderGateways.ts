import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { QuitReminders, type Driver } from './quitReminders'

type Batch = { schedule: { key: string }[]; keep: string[] }

// macOS holds one list of pending reminders for the whole app. Each gateway
// hands over only its own, and names the others so they are left alone. The
// key is the task and its deadline, so a gateway saved twice alerts once.
export class ReminderGateways {
  private readonly held = new Map<string, string[]>()
  private readonly rows = new Map<string, QuitReminders>()
  private tail: Promise<unknown> = Promise.resolve()
  constructor(
    private driver: Driver,
    private root: string,
    private saved: () => string[],
  ) {}
  private file(gateway: string) {
    return gateway
      ? join(this.root, 'gateways', gateway, 'scheduled-reminders.json')
      : join(this.root, 'scheduled-reminders.json')
  }
  private all() {
    return ['', ...this.saved().filter(Boolean)].map((gateway) => [gateway, this.for(gateway)] as const)
  }
  for(gateway: string) {
    const existing = this.rows.get(gateway)
    if (existing) return existing
    const file = this.file(gateway)
    const reminders = new QuitReminders({ syncTasks: (json) => this.sync(gateway, json) }, file, () =>
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 }),
    )
    this.rows.set(gateway, reminders)
    this.held.set(gateway, reminders.keys())
    return reminders
  }
  private sync(gateway: string, json: string) {
    const run = this.tail.then(async () => {
      this.all()
      const batch = JSON.parse(json) as Batch
      const others = [...this.held].filter(([other]) => other !== gateway).flatMap(([, keys]) => keys)
      const accepted = await this.driver.syncTasks(JSON.stringify({ ...batch, others }))
      this.held.set(gateway, [...batch.keep, ...accepted])
      return accepted
    })
    this.tail = run.catch(() => {})
    return run
  }
  /** The gateway whose reminder was clicked in Notification Center. */
  find(key: string) {
    return this.all().find(([, reminders]) => reminders.accepts(key))?.[0]
  }
  async forget(gateway: string) {
    if (!gateway) return
    const reminders = this.for(gateway)
    await reminders.clear()
    this.rows.delete(gateway)
    this.held.delete(gateway)
  }
  async quit() {
    await Promise.allSettled([...this.rows.values()].map((reminders) => reminders.quit()))
  }
}

/** One Mac can have the same gateway open twice. The first window to report a deadline shows it. */
export class ReminderClaims {
  private readonly claims = new Map<string, { gateway: string; until: number }>()
  claim(gateway: string, n: { task?: string; title?: string; expires?: number }, now = Date.now()) {
    if (!n.task || !n.title || !n.expires) return true
    for (const [key, { until }] of this.claims) if (until <= now) this.claims.delete(key)
    const key = JSON.stringify([n.task, n.expires])
    const held = this.claims.get(key)
    if (held && held.gateway !== gateway) return false
    this.claims.set(key, { gateway, until: n.expires })
    return true
  }
}
