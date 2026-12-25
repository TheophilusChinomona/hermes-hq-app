import { cloudAsleep, cloudOnline, type CloudAgent } from '../src/shared/cloud'

function host(address?: string) {
  if (!address) return
  try {
    return new URL(address).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return
  }
}

/** Only an explicit Cloud status or a confirmed stop changes the last known state.
 * A missing agent, poll failure or machine wake is not evidence of a running agent. */
export class CloudSleep {
  private sleeping = new Set<string>()
  constructor(private changed?: (hostname: string, sleeping: boolean) => void) {}
  has(address?: string) {
    return this.sleeping.has(host(address) ?? '')
  }
  /** The person asked for this gateway. Its next read says whether it came up. */
  awake(address?: string) {
    const key = host(address)
    if (key && this.sleeping.delete(key)) this.changed?.(key, false)
  }
  update(agents: Pick<CloudAgent, 'address' | 'status' | 'sleeping'>[]) {
    for (const agent of agents) {
      const key = host(agent.address)
      if (!key) continue
      const asleep =
        agent.sleeping === true || cloudAsleep(agent.status) || /^(stopping|destroying)$/i.test(agent.status)
      if ((!asleep && !cloudOnline(agent.status)) || this.sleeping.has(key) === asleep) continue
      if (asleep) this.sleeping.add(key)
      else this.sleeping.delete(key)
      this.changed?.(key, asleep)
    }
  }
}
