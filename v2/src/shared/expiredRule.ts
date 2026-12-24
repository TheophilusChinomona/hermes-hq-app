export type SaveRuleReply = {
  /** `missing`: this gateway has no such feature. `failed`: nothing was saved. */
  state: 'saved' | 'pending' | 'failed' | 'missing'
  keys?: string[]
}
export type SaveRuleOps = { saveRule: [{ profile: string; sid: string; request: string }, SaveRuleReply] }

export function saveRuleReply(value: unknown): SaveRuleReply {
  const { status, pattern_keys: keys } = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  if (status === 'pending') return { state: 'pending' }
  if (status !== 'saved' && status !== 'already_saved' && status !== 'already_covered') return { state: 'failed' }
  return {
    state: 'saved',
    ...(Array.isArray(keys) && keys.length && keys.every((key) => typeof key === 'string') ? { keys } : {}),
  }
}
