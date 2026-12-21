export class OpenClawError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OpenClawError'
  }
}

export function openClawAddress(raw: string) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value && value.length <= 2048 && !/:\/\//.test(value) && !/[\s\\?#\x00-\x1f\x7f@]/.test(value))
    throw new OpenClawError(
      'INVALID_ADDRESS',
      'Include wss:// (or ws:// for this Mac) in the OpenClaw gateway address.',
    )
  const url = URL.parse(value)
  if (
    !url ||
    value.length > 2048 ||
    !/^(?:https?|wss?):\/\/[^/]/i.test(value) ||
    /[\s\\?#\x00-\x1f\x7f]/.test(value) ||
    value.split('/')[2].includes('@') ||
    url.username ||
    url.password ||
    url.port === '0'
  )
    throw new OpenClawError(
      'INVALID_ADDRESS',
      'Enter the OpenClaw gateway address without credentials, query or fragment.',
    )
  if (url.protocol === 'https:') url.protocol = 'wss:'
  if (url.protocol === 'http:') url.protocol = 'ws:'
  if (url.protocol === 'ws:') {
    // Avoid relying on DNS to keep a plaintext connection on this machine.
    if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
    if (url.hostname !== '127.0.0.1' && url.hostname !== '[::1]')
      throw new OpenClawError(
        'INVALID_ADDRESS',
        'Use wss:// for a remote OpenClaw gateway. ws:// works only on this computer.',
      )
  }
  return url.href
}

// Decode in both processes. The renderer can show the exact destination
// before connecting. Electron verifies the code again against that address.
// Never silently route a one-time credential to a fallback host.
export function openClawSetup(value: string) {
  let data: Record<string, unknown>
  try {
    const raw = value.trim().replace(/^oc-pair:\/\//i, '')
    if (!raw || raw.length > 16384) throw Error()
    const json = raw.startsWith('{')
      ? raw
      : new TextDecoder('utf-8', { fatal: true }).decode(
          Uint8Array.from(atob(raw.replaceAll('-', '+').replaceAll('_', '/')), (ch) => ch.charCodeAt(0)),
        )
    data = JSON.parse(json)
    if (
      typeof data.url !== 'string' ||
      typeof data.bootstrapToken !== 'string' ||
      !/^[^\s\x00-\x1f\x7f|]{1,8192}$/.test(data.bootstrapToken) ||
      'token' in data ||
      'password' in data ||
      'deviceToken' in data ||
      (data.expiresAtMs !== undefined && !Number.isSafeInteger(data.expiresAtMs))
    )
      throw Error()
  } catch {
    throw Error('Paste a complete OpenClaw setup code.')
  }
  if (typeof data.expiresAtMs === 'number' && data.expiresAtMs <= Date.now())
    throw Error('This setup code expired. Get a new code from OpenClaw.')
  const address = openClawAddress(data.url)
  if (data.tlsFingerprint !== undefined) {
    if (!address.startsWith('wss://')) throw Error('A TLS fingerprint requires a wss:// gateway.')
    return {
      address,
      bootstrapToken: data.bootstrapToken,
      tlsFingerprint: certificatePin(data.tlsFingerprint),
    }
  }
  return { address, bootstrapToken: data.bootstrapToken }
}

export function certificatePin(raw: unknown) {
  const pin =
    typeof raw === 'string'
      ? raw
          .trim()
          .replace(/^sha-?256[: ]/i, '')
          .trim()
      : ''
  if (!/^(?:[a-f0-9]{64}|(?:[a-f0-9]{2}:){31}[a-f0-9]{2})$/i.test(pin))
    throw Error('Check the SHA-256 certificate fingerprint.')
  return pin.replaceAll(':', '').toUpperCase().match(/../g)!.join(':')
}
