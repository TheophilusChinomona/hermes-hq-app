import type { CommandCatalog } from './hermesCommands'
import { catalogEntries } from './hermesCommands'

export type ChatApprovalRequest = {
  profile: string
  sid: string
  action: 'status' | 'on' | 'off'
}
/** `supported` is false on a Hermes without this chat option. `report` lists what was skipped. */
export type ChatApprovalState = { supported: boolean; on: boolean; skipped: number; report?: string }

export const offersPreapproved = (catalog: CommandCatalog) =>
  catalogEntries(catalog).some(([name, detail]) =>
    name.toLowerCase() === '/approvals' && typeof detail === 'string' && /\bpreapproved\b/i.test(detail))

export function readApprovalStatus(text: string) {
  const mode = /^Approval mode: (manual|smart|off)\b/m.exec(text)?.[1]
  const active = /^This chat: preapproved-only \((\d+) skipped/m.exec(text)
  return { mode, on: !!active, skipped: active ? Number(active[1]) : 0 }
}
export const asksPreapproved = (arg: string) => arg.trim().toLowerCase() === 'preapproved'
