import { linkedPhoto } from '../src/shared/linkedBots'
import { isHeadMirror, record } from '../src/shared/identity'
import type { GatewayBot } from '../src/shared/gateways'
import type { Bot } from '../src/shared/types'

type Kept = { image: string; revision?: string }

/** The last photo seen for each Bot, held in memory for one sign-in per gateway.
 * It bridges the moment when a gateway’s window opens or closes and its photos load again. */
export class RosterPhotos {
  private gateways = new Map<string, { grant: string; bots: Map<string, Kept> }>()
  constructor(private wait = 3000) {}
  private bots(id: string, grant: string) {
    let kept = this.gateways.get(id)
    if (kept?.grant !== grant) this.gateways.set(id, (kept = { grant, bots: new Map() }))
    return kept.bots
  }
  forget(id: string) {
    this.gateways.delete(id)
  }
  /** An open window reports its own photos. Keep the last one until a photo it expects has loaded. */
  live(id: string, grant: string, rows: GatewayBot[]): GatewayBot[] {
    const kept = this.bots(id, grant)
    return rows.map((bot) => {
      const image = linkedPhoto(bot?.face?.image)
      if (image) kept.set(bot.profile, { image })
      else if (!bot?.photoPending) kept.delete(bot?.profile)
      else if (bot.face && kept.has(bot.profile))
        return { ...bot, face: { ...bot.face, image: kept.get(bot.profile)!.image } }
      return bot
    })
  }
  /** A gateway without a window. Read each changed photo once, and never hold up the list for long. */
  async read(id: string, grant: string, rows: Bot[], load: (profile: string) => Promise<unknown>, wait = this.wait) {
    const kept = this.bots(id, grant)
    const wanted = rows.filter((bot) => !bot.members && (bot.photo || bot.hasAvatar))
    const owners = new Set(wanted.map((bot) => bot.id))
    // Only its own window knows a group's photo, so that one stays while the window is closed.
    for (const profile of kept.keys()) if (!owners.has(profile) && !profile.startsWith('room:')) kept.delete(profile)
    const queue = wanted.filter((bot) => {
      const old = kept.get(bot.id)
      return !old || !bot.avatarRevision || old.revision !== bot.avatarRevision
    })
    let late = false
    const work = Promise.all([0, 1, 2, 3].map(async () => {
      while (!late && queue.length) {
        const bot = queue.shift()!
        try {
          const asset = record(await load(bot.id))
          if (late) return
          const image = asset.found ? linkedPhoto(asset.data) : undefined
          if (image && !(bot.avatarRevision && isHeadMirror(image))) kept.set(bot.id, { image, revision: bot.avatarRevision })
          else kept.delete(bot.id)
        } catch { /* Keep the last photo. The next read tries again. */ }
      }
    }))
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([work, new Promise<void>((done) => { timer = setTimeout(done, Math.max(0, wait)) })])
    clearTimeout(timer)
    late = true
    return new Map([...kept].map(([profile, { image }]) => [profile, image]))
  }
}
