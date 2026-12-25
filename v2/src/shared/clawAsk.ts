// When an OpenClaw gateway asks before a command runs. Its own words.
export const askModes = [
  ['off', 'Off', 'Never ask before a command runs'],
  ['on-miss', 'On miss', 'Ask when a command is not on the allowlist'],
  ['always', 'Always', 'Ask before every command'],
] as const
export type AskMode = (typeof askModes)[number][0]
export const askMode = (value: unknown) => askModes.find(([id]) => id === value)?.[0]
export type ClawAskInput = { profile: string } & ({ action: 'read' } | { action: 'set'; mode: AskMode })
// Absent when this gateway has no such policy.
export type ClawAsk = { mode?: AskMode; canEdit: boolean; note?: string }
