export type BrowserAccess = {
  real: boolean
  address: 'managed' | 'custom' | 'environment' | 'none'
  cloud: boolean
  lightpanda: boolean
  privateURLs: boolean
  localRouting: boolean
  globalPrivate: boolean
  blocker?: 'no_profile' | 'no_default_browser'
}
export type BrowserFix = 'clear' | 'local' | 'automatic' | 'sidecar' | 'restrict' | 'disable'
export type BrowserIssue = { message: string; label?: string; fix?: BrowserFix }
export const browserFixes: Record<BrowserFix, { key: string; value: string | boolean }> = {
  clear: { key: 'browser.cdp_url', value: '' },
  local: { key: 'browser.cloud_provider', value: 'local' },
  automatic: { key: 'browser.engine', value: 'auto' },
  sidecar: { key: 'browser.auto_local_for_private_urls', value: true },
  restrict: { key: 'browser.allow_private_urls', value: false },
  disable: { key: 'browser.use_real_profile', value: false },
}
export function browserAccess(value: (key: string) => unknown, blocker?: unknown): BrowserAccess {
  const get = (key: string) => value('browser.' + key)
  const normalized = (x: unknown) => (typeof x === 'string' ? x.toLowerCase().trim() : '')
  const cdp = normalized(get('cdp_url'))
  const match = /^(?:http|ws):\/\/(?:localhost|127\.0\.0\.1|\[::1\]):([0-9]{1,5})\/?$/.exec(cdp)
  const managed = match && Number(match[1]) > 0 && Number(match[1]) <= 65535
  return {
    real: get('use_real_profile') === true,
    address: managed ? 'managed' : cdp ? 'custom' : 'none',
    cloud: !['', 'none', 'off', 'false', 'local', 'camofox'].includes(normalized(get('cloud_provider'))),
    lightpanda: normalized(get('engine')) === 'lightpanda',
    privateURLs: get('allow_private_urls') === true,
    localRouting: get('auto_local_for_private_urls') !== false,
    globalPrivate: value('security.allow_private_urls') === true,
    blocker: blocker === 'no_profile' || blocker === 'no_default_browser' ? blocker : undefined,
  }
}
export function browserIssues(p: BrowserAccess) {
  const issues: BrowserIssue[] = []
  if (p.real) {
    if (p.address === 'managed')
      issues.push({
        message: 'HQ’s managed Chrome currently overrides the default browser profile.',
        label: 'Use default browser',
        fix: 'clear',
      })
    if (p.address === 'custom')
      issues.push({
        message: 'A custom browser address overrides your default browser profile.',
        label: 'Clear browser address',
        fix: 'clear',
      })
    if (p.address === 'environment')
      issues.push({
        message:
          'A browser address set on the Hermes host takes precedence. Remove that override on the host or turn off profile access.',
        label: 'Turn off profile access',
        fix: 'disable',
      })
    if (p.cloud)
      issues.push({
        message:
          'Ordinary browsing still uses the cloud provider. Your default sign-ins are available only to local sessions.',
        label: 'Use local browsing',
        fix: 'local',
      })
    if (p.lightpanda)
      issues.push({
        message: 'Lightpanda cannot use a Chromium profile. Choose automatic for consistent local sessions.',
        label: 'Switch to automatic',
        fix: 'automatic',
      })
    if (p.blocker)
      issues.push({
        message:
          p.blocker === 'no_profile'
            ? 'Open the default Chromium browser on the host once to create a profile.'
            : 'The gateway needs Chrome, Edge, Brave or Chromium as its default browser to use saved logins.',
        label: 'Turn off profile access',
        fix: 'disable',
      })
  }
  if (p.cloud && !p.localRouting)
    issues.push({
      message:
        'Private addresses cannot use the cloud browser. Local routing is off, so requests to local sites may fail.',
      label: 'Route private sites locally',
      fix: 'sidecar',
    })
  if (p.address !== 'none' && p.cloud)
    issues.push({
      message:
        'The fixed browser address takes precedence over the cloud provider. Check which browser owns this Bot before switching.',
    })
  if (p.privateURLs && p.globalPrivate === false)
    issues.push({
      message:
        'The browser permits private URLs while other network tools restrict them. Review that exception before continuing.',
      label: 'Restrict private URLs',
      fix: 'restrict',
    })
  if (!p.privateURLs && p.globalPrivate)
    issues.push({
      message:
        'Other network tools allow private URLs. Restricting the browser alone does not change those tools.',
    })
  return issues
}
export function routingSummary(p: BrowserAccess) {
  if (p.address !== 'none')
    return 'The configured browser address determines where pages open. Check its network access on the host.'
  if (p.cloud)
    return p.localRouting
      ? 'Private sites open in a separate local browser on the gateway computer. Ordinary sites use the cloud.'
      : 'Local routing for private sites is off.'
  return 'Local Chromium can reach sites on the gateway computer’s network. Cloud browser restrictions do not apply to local Chromium.'
}
