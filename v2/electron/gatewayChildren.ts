import { placement, underBot } from '../src/shared/chatPlacement'
import type { GatewayChildren } from '../src/shared/gateways'
import type { SidebarBatch } from './linkedHistory'
import type { OwnerReads, ReadOwner } from './ownerReads'

const changed = 'This gateway changed. Refresh and try again.'

/** Chat titles under another gateway's Bots, for the shared Bots list. Only the
 * gateway's own window, or its connection for the shared list while that window
 * is closed, can supply them, and only for a Bot it still permits. Nothing here
 * opens a chat or keeps a copy. */
export async function gatewayChildren(
  reads: OwnerReads<SidebarBatch>,
  owner: ReadOwner<SidebarBatch> | undefined,
  id: string,
  choices: unknown,
  allowed: () => boolean,
): Promise<GatewayChildren[]> {
  if (!Array.isArray(choices) || !choices.length || choices.length > 500 || !allowed()) throw Error(changed)
  const wanted = choices.map((choice: { profile?: unknown; mode?: unknown } | null) => {
    const { profile, mode } = choice ?? {}
    if (
      typeof profile !== 'string' ||
      !profile ||
      profile.length > 512 ||
      typeof mode !== 'string' ||
      placement(mode) === 'off'
    )
      throw Error(changed)
    return { profile, mode }
  })
  if (new Set(wanted.map((w) => w.profile)).size !== wanted.length) throw Error(changed)
  const offered = owner ? wanted.filter(({ profile }) => owner.permits(profile)) : []
  if (!offered.length) return []
  const { value, current } = await reads.read(
    id,
    offered.map((w) => w.profile),
    allowed,
  )
  if (!current()) throw Error(changed)
  return offered.flatMap(({ profile, mode }) => {
    const { shown, more } = underBot(value.rows.get(profile) ?? [], mode, [])
    return shown.length ? [{ profile, shown, more, partial: value.partial }] : []
  })
}
