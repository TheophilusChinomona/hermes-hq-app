import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { record, string } from '../src/shared/identity'
import { cloudFailed, type CloudAgent, type CloudBuilding } from '../src/shared/cloud'

const hour = 3600_000
/**
 * The Hermes Cloud agent this Mac asked Nous for and hasn't signed in to yet. Nous can take twenty minutes,
 * so it is found again by id, or by name when the answer never came back, the next time Hermes Cloud opens.
 */
export class CloudPending {
  constructor(
    private path?: string,
    private saved: (address: string) => boolean = () => false,
  ) {}
  private memory?: CloudBuilding
  read(): CloudBuilding | undefined {
    if (!this.path) return this.memory
    try {
      const row = record(JSON.parse(readFileSync(this.path, 'utf8')))
      const name = string(row.name).slice(0, 512)
      if (!name || typeof row.made !== 'number' || !Number.isFinite(row.made)) return
      return { name, made: row.made, id: string(row.id) || undefined, size: string(row.size) || undefined }
    } catch {
      return
    }
  }
  save(value: CloudBuilding) {
    this.memory = value
    if (!this.path) return
    try {
      writeFileSync(this.path, JSON.stringify(value), { mode: 0o600 })
    } catch {
      // Without storage the wait can't be picked up after closing. Creating the agent still works.
    }
  }
  clear() {
    this.memory = undefined
    if (this.path) rmSync(this.path, { force: true })
  }
  /** The agent still being built, once this account lists it, or while its creation is still settling. */
  resume(agents: CloudAgent[], now = Date.now()): CloudBuilding | undefined {
    const pending = this.read()
    if (!pending) return
    const agent = agents.find((row) =>
      pending.id ? row.id === pending.id : row.name.toLowerCase() === pending.name.toLowerCase(),
    )
    if (!agent) {
      if (now - pending.made > hour) this.clear()
      return now - pending.made < 5 * 60_000 ? pending : undefined
    }
    if (cloudFailed(agent.status) || (agent.address && this.saved(agent.address))) {
      this.clear()
      return
    }
    if (!pending.id) this.save({ ...pending, id: agent.id })
    return { ...pending, id: agent.id }
  }
}
