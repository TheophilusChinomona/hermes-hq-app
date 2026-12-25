import { config, type Config } from './config'
import type { Completed, Page } from './page'

const lost = 'Gateway disconnected during apply; refresh to verify whether changes were applied.'
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
// HQ connects again by itself a few seconds after a gateway goes away. The iPhone waits about as long in all.
const patience = 50_000

/**
 * Applying can restart the gateway, which closes this connection before it answers. As on the iPhone, wait for the
 * gateway to come back and read its configuration, and never send the change again.
 */
export async function applyConfig(
  p: Page,
  params: { raw: string; baseHash: string },
  landed: (now: Config) => boolean,
  done: string,
): Promise<string | Completed> {
  const gateway = p.host.gateway?.()
  try {
    await p.call('config.apply', params, 'admin', 35000)
    if (p.wire.valid()) return done
  } catch (e) {
    if (p.wire.valid()) {
      if ((e as { persistedConfig?: unknown } | undefined)?.persistedConfig !== true) throw e
      return 'Saved to disk, but live reload did not finish. Check the gateway, then apply the changes again.'
    }
  }
  const until = Date.now() + patience
  // Eight answers that don't show the change are enough. Time without a connection doesn't count.
  for (let answers = 0; answers < 8 && Date.now() < until;) {
    await pause(600)
    if (p.signal.aborted || p.host.gateway?.() !== gateway) break
    let page: Page | undefined
    try {
      page = p.renew?.()
      if (!page) break
      const now = await config(page, 6000)
      answers++
      if (landed(now)) return { notice: 'Configuration applied (gateway restarted).', restarted: true }
    } catch {
      /* Not connected yet, or still starting. */
    } finally {
      page?.dispose()
    }
  }
  throw Error(lost)
}
