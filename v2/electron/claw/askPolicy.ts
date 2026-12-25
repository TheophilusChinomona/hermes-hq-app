import { isDeepStrictEqual } from 'node:util'
import { askMode, type ClawAsk, type ClawAskInput } from '../../src/shared/clawAsk'
import { record } from '../../src/shared/identity'
import { text, type Data } from './fields'
import type { Page } from './page'

const get = 'exec.approvals.get',
  set = 'exec.approvals.set'
const locked = 'This device can’t change the approval policy. It needs the gateway’s admin scope.'
const unknown = 'The gateway’s approval mode is one this app does not know.'
function read(data: Data) {
  const file = record(data.file)
  const own = record(file.defaults).ask
  // The gateway asks on a miss when it says nothing about its default.
  const mode = askMode(own ?? record(data.resolvedDefaults).ask ?? 'on-miss')
  return { file, hash: text(data.hash ?? data.baseHash), mode }
}
/** The policy as a chat's model panel shows it. Only the ask default is ever saved. */
export async function askPolicy(p: Page, q: ClawAskInput): Promise<ClawAsk | undefined> {
  if (!p.wire.supports(get)) return
  if (!p.wire.allows('admin', get)) return { canEdit: false, note: locked }
  const canEdit = p.can(set, 'admin')
  // Reading is allowed while changes are off on this Mac.
  const data = await p.call(get)
  const { mode } = read(data)
  if (q.action === 'read') return { mode, canEdit, ...(mode ? {} : { note: unknown }) }
  const next = askMode(q.mode)
  if (q.action !== 'set' || !next) throw Error('Choose Off, On miss or Always.')
  p.assert(set, 'admin')
  if (next === mode) return { mode, canEdit }
  await p.host.approve()
  // Approving can take a while. Save over the newest file only if it is still the one that was read.
  const latest = await p.call(get)
  const { file, hash } = read(latest)
  if (!isDeepStrictEqual(latest.file, data.file) || (!hash && latest.exists !== false))
    throw Error('Approval rules changed. Refresh and review them again.')
  await p.call(
    set,
    {
      file: { ...file, version: file.version ?? 1, defaults: { ...record(file.defaults), ask: next } },
      ...(hash ? { baseHash: hash } : {}),
    },
    'admin',
  )
  return { mode: next, canEdit }
}
