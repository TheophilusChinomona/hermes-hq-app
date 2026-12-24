/** An SSH machine saved on the gateway, and whether its Bots may run commands there. */
export type AgentMachine = {
  id: string
  label: string
  host: string
  user: string
  port?: number
  /** A file on the gateway's computer, never on this Mac. */
  keyPath: string
  allowed: boolean
}
export type MachineDraft = Omit<AgentMachine, 'id'> & { id?: string }
export type MachinesRequest =
  | { action: 'list' }
  // `shown`: the saved machine as the person saw it. The request is refused when the gateway has another one now.
  // `confirmed`: the person agreed that Bots may run commands on that exact machine.
  | { action: 'allow'; id: string; allowed: false }
  | { action: 'allow'; id: string; allowed: true; shown: AgentMachine; confirmed?: boolean }
  | { action: 'save'; machine: MachineDraft; shown?: AgentMachine; confirmed?: boolean }
  | { action: 'test' | 'remove'; id: string; shown: AgentMachine }
/** Nothing at all when the gateway does not keep this list. */
export type MachinesView = { machines?: AgentMachine[]; test?: { ok: boolean; version?: string } } | undefined

export const machineTarget = ({ host, user, port }: Pick<AgentMachine, 'host' | 'user' | 'port'>) =>
  (user.trim() ? user.trim() + '@' : '') + host.trim() + (port && port !== 22 ? ':' + port : '')

/** Names Bots already use for the gateway's computer and for the person's. */
const reserved = ['agent', 'user']
/** Hermes makes a new machine's id from its name. */
const nameId = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** Why a machine cannot be saved, as a catalog key. An empty name or address is only incomplete. */
export function machineProblem({ id, label, host, port }: MachineDraft): string | undefined {
  if (reserved.includes((id || nameId(label)).toLowerCase())) return '“%@” is a name Hermes keeps for itself. Choose another.'
  if (/\s/.test(host.trim())) return 'The address can’t contain spaces.'
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) return 'The port is a number from 1 to 65535.'
}
export const machineComplete = (draft: MachineDraft) =>
  !!draft.label.trim() && !!draft.host.trim() && !machineProblem(draft)
/** The same computer, reached as the same person with the same key. */
export const sameTarget = (a: MachineDraft, b: MachineDraft) =>
  a.host.trim() === b.host.trim() && a.user.trim() === b.user.trim() && (a.port ?? 22) === (b.port ?? 22) && a.keyPath.trim() === b.keyPath.trim()
export const sameMachine = (a: MachineDraft, b: MachineDraft) =>
  sameTarget(a, b) && a.label.trim() === b.label.trim() && a.allowed === b.allowed
/** Access is agreed for one target, so moving an allowed machine asks again. */
export const machineNeedsConfirm = (next: MachineDraft, before?: AgentMachine) =>
  next.allowed && (!before?.allowed || !sameTarget(before, next))
