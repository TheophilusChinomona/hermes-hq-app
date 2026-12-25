import type { ProviderLimits } from './usageLimits'

// Which providers can hold a second account, as in the iPhone app.
const signsIn = new Set([
  'anthropic',
  'nous',
  'openai-codex',
  'xai-oauth',
  'qwen-oauth',
  'minimax-oauth',
  'openrouter',
])
const noKeys = new Set([
  'nous',
  'openai-codex',
  'xai-oauth',
  'qwen-oauth',
  'minimax-oauth',
  'copilot',
  'copilot-acp',
  'moa',
])

/** How a provider takes a second account beside the first. */
export const accountWays = (key: string) => ({ signIn: signsIn.has(key), key: !!key && !noKeys.has(key) })
export function poolKey(slug: string) {
  const key = slug.trim().toLowerCase()
  return key === 'claude-code' || key.startsWith('claude-subscription') ? 'anthropic' : key
}
/** What to offer under a provider's last plan: its accounts when it has several, a backup when it is running out. */
export function accountOffer(groups: ProviderLimits[], index: number): 'manage' | 'backup' | undefined {
  const group = groups[index]
  const own = groups.filter((other) => other.slug === group.slug)
  const key = poolKey(group.slug)
  if (own.at(-1) !== group || (!accountWays(key).signIn && !accountWays(key).key)) return
  if (own.length > 1) return 'manage'
  const strained =
    group.status === 'Rate limited' ||
    group.windows.some((w) => 100 - w.left >= group.warn) ||
    group.notes.some(({ label }) => label.startsWith('Used up') || /rate.limited/i.test(label))
  return strained ? 'backup' : undefined
}
