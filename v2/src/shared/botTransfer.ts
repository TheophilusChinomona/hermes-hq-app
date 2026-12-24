/** Copying bots from this window's gateway to a hosted agent, beside the bots already there. */
export type TransferBot = { id: string; name: string }
export type TransferChoice = { id: string; name: string }
export type TransferOffer = {
  /** Why nothing can be copied now, in words for the person. */
  problem?: string
  bots: TransferBot[]
  /** Names already used there. */
  taken: string[]
  /** The computer or server the bots come from, to tell two copies apart. */
  host: string
}
export type TransferJob = {
  address: string
  phase: 'packing' | 'copying' | 'adding' | 'done' | 'failed' | 'cancelled'
  /** 0 to 1 while copying. */
  progress?: number
  error?: string
  created: string[]
  failed: { name: string; error: string }[]
  messagingOff: string[]
  routinesPaused: number
  /** Providers each new bot has to be signed in to again. */
  signIns: { name: string; providers: string[] }[]
  undo?: 'ready' | 'working' | 'done'
}
export type BotTransferOps = {
  botTransfer: [
    | { action: 'offer'; address: string }
    | { action: 'start'; address: string; bots: TransferChoice[] }
    | { action: 'status' | 'cancel' | 'undo' | 'clear' },
    { offer?: TransferOffer; job?: TransferJob },
  ]
}
export const transferRunning = (job?: TransferJob) =>
  !!job && (['packing', 'copying', 'adding'].includes(job.phase) || job.undo === 'working')

const reserved = ['default', 'hermes', 'root', 'sudo', 'test', 'tmp']
export const botName = (name: string) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) && !reserved.includes(name)
const slug = (text: string) =>
  text.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 64)

/** A free name for each bot: its own when it can keep it, else one that says where it came from. */
export function suggestNames(bots: TransferBot[], taken: string[], host: string) {
  const used = new Set(taken.map((name) => name.toLowerCase()))
  for (const { id } of bots) if (botName(id) && !used.has(id)) used.add(id + '\n')
  const names: Record<string, string> = {}
  for (const { id, name } of bots) {
    if (used.delete(id + '\n')) {
      used.add(id)
      names[id] = id
      continue
    }
    const base = (id === 'default' ? [slug(name), slug(host)] : [slug(id + '-' + host), id]).find(botName) ?? 'bot'
    let pick = base
    for (let n = 2; used.has(pick) || used.has(pick + '\n') || !botName(pick); n++) pick = base.slice(0, 60) + '-' + n
    used.add(pick)
    names[id] = pick
  }
  return names
}

export type NameProblem = 'invalid' | 'taken' | 'duplicate'
export function nameProblem(name: string, names: string[], taken: string[]): NameProblem | undefined {
  if (!botName(name)) return 'invalid'
  if (taken.some((other) => other.toLowerCase() === name)) return 'taken'
  if (names.filter((other) => other === name).length > 1) return 'duplicate'
}
