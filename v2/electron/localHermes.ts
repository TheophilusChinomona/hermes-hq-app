import { readFileSync } from 'node:fs'
import { record } from '../src/shared/identity'

/** Hermes's own note about its gateway. Undefined when it says nothing useful. */
export function localRunning(file: string, alive = processAlive): boolean | undefined {
  try {
    const { pid, gateway_state } = record(JSON.parse(readFileSync(file, 'utf8')))
    if (gateway_state === 'stopped') return false
    return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 ? alive(pid) : undefined
  } catch {
    return
  }
}
function processAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether the shared Bots list may connect to Hermes on this Mac by itself. The list can never
 * start Hermes, so it does not keep asking one that is missing or not running. */
export class LocalHermes {
  private refused = false
  constructor(
    private installed: () => boolean,
    private running: () => boolean | undefined,
  ) {}
  wanted() {
    const running = this.running()
    return running !== false && (running || !this.refused) && this.installed()
  }
  report(online: boolean) {
    this.refused = !online
  }
}
