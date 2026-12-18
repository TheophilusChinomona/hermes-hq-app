import { createHmac, randomBytes } from 'node:crypto'
import { record } from '../src/shared/identity'
import { browserAccess, browserIssues, browserFixes, type BrowserFix } from '../src/shared/browserPolicy'
import type { GatewayHttp } from './gatewayHttp'
type Query = { profile: string; edit?: { revision: string; fix: BrowserFix } }
export type BrowserPolicyOps = {
  browserPolicy: [Query, Awaited<ReturnType<ReturnType<typeof browserPolicy>>>]
}
export function browserPolicy(
  http: GatewayHttp,
  owner: (profile: string) => string | undefined,
  busy: (profile: string) => boolean,
) {
  const salt = randomBytes(32),
    writing = new Set<string>()
  return async ({ profile, edit }: Query) => {
    const target = owner(profile)
    if (!target || profile === 'all') throw Error('Choose a connected Bot.')
    const request = { profile, path: '/api/config', includeDefaultProfile: true }
    const stale = 'The browser settings changed. Refresh before continuing.'
    const check = () => {
      if (owner(profile) !== target) throw Error(stale)
    }
    const read = async () => {
      check()
      const [data, status] = await Promise.all([
        http(request),
        http({ ...request, path: '/api/status' }).catch(() => ({}) as Record<string, unknown>),
      ])
      check()
      const browser = record(data.browser)
      if (typeof browser.use_real_profile !== 'boolean') throw Error('Browser settings unavailable.')
      const policy = browserAccess((key) => {
        const [section, id] = key.split('.')
        return record(data[section])[id]
      }, status.real_browser_profile_blocker)
      const revision = createHmac('sha256', salt)
        .update(JSON.stringify([target, browser, policy]))
        .digest('hex')
      return { policy, revision }
    }
    if (!edit) return read()
    if (writing.has(profile) || busy(profile))
      throw Error('Close the active browser or wait for its update first.')
    writing.add(profile)
    try {
      const before = await read()
      const fix = edit.fix
      if (
        before.revision !== edit.revision ||
        !Object.hasOwn(browserFixes, fix) ||
        !browserIssues(before.policy).some((i) => i.fix === fix) ||
        busy(profile)
      )
        throw Error(stale)
      const { key, value } = browserFixes[fix]
      const reply = await http({
        ...request,
        method: 'PUT',
        body: { config: { browser: { [key.slice('browser.'.length)]: value } } },
      })
      const after = await read()
      if (reply.ok === false || browserIssues(after.policy).some((i) => i.fix === fix))
        throw Error('The gateway could not verify the new browser settings.')
      return after
    } finally {
      writing.delete(profile)
    }
  }
}
