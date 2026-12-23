import type { McpAction } from '../src/shared/agent'
function pairs(input: unknown, headers: boolean) {
  if (input === undefined) return {}
  const keys = new Set<string>(),
    values: Record<string, string> = Object.create(null)
  if (!Array.isArray(input) || input.length > 64) throw Error('Use up to 64 named values.')
  for (const pair of input) {
    if (!pair || typeof pair.key !== 'string' || typeof pair.value !== 'string')
      throw Error('Check the server settings.')
    const key = pair.key.trim(),
      value = pair.value
    if (!key && !value) continue
    const normalized = headers ? key.toLowerCase() : key
    const valid = headers
      ? /^[A-Za-z0-9][A-Za-z0-9_-]{0,126}$/.test(key) &&
        !/^(?:host|content-length|proxy-.*|transfer-encoding|connection|upgrade|te|trailer|x-hermes-.*)$/i.test(
          key,
        )
      : /^[A-Za-z_][A-Za-z0-9_]{0,159}$/.test(key) &&
        !/^(?:DYLD_|LD_|GIT_|PYTHON|NODE_|HERMES_HOME|PATH$|HOME$|SHELL$|BASH_ENV$|ENV$|ZDOTDIR$)/i.test(key)
    if (
      !valid ||
      keys.has(normalized) ||
      ['__proto__', 'prototype', 'constructor'].includes(normalized) ||
      value.length > 8192 ||
      /[\x00\r\n]/.test(value)
    )
      throw Error(
        'Each ' +
          (headers ? 'header' : 'environment variable') +
          ' needs a valid, unique name and a single-line value.',
      )
    keys.add(normalized)
    values[key] = value
  }
  return Object.keys(values).length
    ? { [headers ? 'headers' : 'env']: Object.fromEntries(Object.entries(values)) }
    : {}
}
export function mcpOptions(q: Extract<McpAction, { action: 'url' | 'command' }>): Record<string, unknown> {
  if (q.action === 'command') {
    const { cwd } = q
    if (
      cwd !== undefined &&
      (typeof cwd !== 'string' ||
        cwd.length > 4096 ||
        /[\x00-\x1f]/.test(cwd) ||
        (!!cwd.trim() && !/^(?:\/|[A-Za-z]:[\\/])/.test(cwd.trim())))
    )
      throw Error('Enter an absolute working directory on the gateway.')
    return { ...pairs(q.env, false), ...(cwd?.trim() ? { cwd: cwd.trim() } : {}) }
  }
  const headers = pairs(q.headers, true)
  if (q.token && headers.headers)
    throw Error(
      'Use a single bearer token or custom headers. The gateway replaces custom headers when saving a bearer token.',
    )
  if (q.oauth && Object.keys(headers.headers ?? {}).some((key) => key.toLowerCase() === 'authorization'))
    throw Error('OAuth supplies its own authorization header.')
  if (!q.oauth) return headers
  const { clientId = '', scope = '' } = q
  if (
    typeof clientId !== 'string' ||
    typeof scope !== 'string' ||
    clientId.length > 512 ||
    scope.length > 2048 ||
    /[\x00-\x20]/.test(clientId) ||
    /[\x00-\x1f]/.test(scope)
  )
    throw Error('Check the OAuth client ID and scopes.')
  return {
    ...headers,
    ...(clientId || scope.trim()
      ? {
          oauth: {
            ...(clientId ? { client_id: clientId } : {}),
            ...(scope.trim() ? { scope: scope.trim() } : {}),
          },
        }
      : {}),
  }
}
