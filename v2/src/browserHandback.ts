import type { AgentConfig } from './shared/agent'

const value = (data: AgentConfig, key: string) => data.fields.find((field) => field.key === key)?.value

/** After the real profile is turned off, the HQ browser add-on takes its own Chrome back, as on iPhone. */
export async function handBackBrowser(profile: string, before: AgentConfig, after: AgentConfig) {
  const real = 'browser.use_real_profile'
  if (value(before, real) !== true || value(after, real) !== false || value(after, 'browser.cdp_url'))
    return after
  try {
    const { choice, review } = await window.hq.call('watchConfig', { profile })
    if (choice?.reason !== 'real_profile' || !choice.takeover || !review) return after
    await window.hq.call('watchConfig', { profile, change: { mode: 'takeover' }, review })
    return await window.hq.call('agentConfig', { profile })
  } catch {
    // The setting itself is saved. Watch browser still offers the same step, with its own errors.
    return after
  }
}
