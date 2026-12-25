import { isPrivateCleartextHost } from './privateHost'

export class OpenClawError extends Error {
  readonly retryable?: boolean
  readonly retryAfterMs?: number
  readonly reason?: string
  // The pairing request a person approves on the gateway.
  requestId?: string
  constructor(
    readonly code: string,
    message: string,
    options?: { retryable?: boolean; retryAfterMs?: number; reason?: string },
  ) {
    super(message)
    this.name = 'OpenClawError'
    if (options?.retryable) this.retryable = true
    if (
      typeof options?.retryAfterMs === 'number' &&
      Number.isSafeInteger(options.retryAfterMs) &&
      options.retryAfterMs > 0
    )
      this.retryAfterMs = options.retryAfterMs
    if (options?.reason) this.reason = options.reason
  }
}

export function openClawAddress(raw: string) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value && value.length <= 2048 && !/:\/\//.test(value) && !/[\s\\?#\x00-\x1f\x7f@]/.test(value))
    throw new OpenClawError(
      'INVALID_ADDRESS',
      'Include wss:// in the OpenClaw gateway address (or ws:// on this computer or a private network).',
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
    // Anywhere else, plaintext needs a private network, and sign-in warns first.
    if (!isPrivateCleartextHost(url.hostname))
      throw new OpenClawError(
        'INVALID_ADDRESS',
        'Use wss:// for a public OpenClaw gateway. ws:// works only on this computer or a private network.',
      )
  }
  return url.href
}
/** A connection other people on the network could read. Loopback stays on this computer. */
export function unencryptedOpenClaw(address: string) {
  const url = URL.parse(address)
  return (
    url?.protocol === 'ws:' &&
    !/^127\./.test(url.hostname) &&
    url.hostname !== '[::1]' &&
    url.hostname !== 'localhost'
  )
}

type Setup = {
  address: string
  bootstrapToken?: string
  token?: string
  password?: string
  tlsFingerprint?: string
  limitedAccess?: true
}
type Payload = Record<string, unknown>

function decodePayload(raw: string): Payload {
  const json = raw.startsWith('{')
    ? raw
    : new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(
          atob(
            raw
              .replace(/^oc-pair:\/\//i, '')
              .replaceAll('-', '+')
              .replaceAll('_', '/'),
          ),
          (ch) => ch.charCodeAt(0),
        ),
      )
  const value = JSON.parse(json)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error()
  return value
}

function setupPayload(raw: string): Payload {
  if (/^openclaw:\/\//i.test(raw)) {
    const url = new URL(raw)
    if (
      url.host !== 'gateway' ||
      url.username ||
      url.password ||
      url.hash ||
      (url.pathname && url.pathname !== '/')
    )
      throw Error()
    const fields = Object.fromEntries(url.searchParams)
    if (
      Object.keys(fields).length !== url.searchParams.size ||
      'url' in fields ||
      'setupCode' in fields ||
      !/^(?:0|1|true|false|yes|no)$/i.test(fields.tls ?? '')
    )
      throw Error()
    return {
      ...fields,
      tls: /^(?:1|true|yes)$/i.test(fields.tls),
      port: Number(fields.port ?? 18789),
      ...('expiresAtMs' in fields ? { expiresAtMs: Number(fields.expiresAtMs) } : {}),
    }
  }
  if (!raw.startsWith('{') && /\s/.test(raw)) {
    // A copied /pair message can contain a display address. Never use it for authentication.
    const candidates = raw.match(/(?:oc-pair:\/\/)?[A-Za-z0-9_-]{20,}={0,2}/gi) ?? []
    const codes = candidates.filter((candidate) => /^(?:oc-pair:\/\/)?ey/i.test(candidate))
    if (codes.length !== 1) throw Error()
    raw = codes[0]
  }
  return decodePayload(raw)
}

// Decode independently on either side of IPC. The inner setup code owns the
// endpoint and credentials. An envelope may only further restrict the grant.
export function openClawSetup(value: string): Setup {
  let data: Payload
  let envelope: Payload
  let destination: string
  let credential: 'bootstrapToken' | 'token' | 'password'
  try {
    const raw = value.trim()
    if (!raw || raw.length > 16384) throw Error()
    envelope = setupPayload(raw)
    data = envelope
    if ('setupCode' in envelope) {
      if (typeof envelope.setupCode !== 'string') throw Error()
      data = decodePayload(envelope.setupCode.trim())
      if ('setupCode' in data) throw Error()
    }
    for (const source of [envelope, data])
      if (source.expiresAtMs !== undefined && !Number.isSafeInteger(source.expiresAtMs)) throw Error()
    const keys = (['bootstrapToken', 'token', 'password'] as const).filter((k) => k in data)
    if (keys.length !== 1 || 'deviceToken' in data) throw Error()
    credential = keys[0]
    const secret = data[credential]
    if (
      typeof secret !== 'string' ||
      !secret.trim() ||
      secret.length > 8192 ||
      /[\x00-\x1f\x7f]/.test(secret) ||
      (credential !== 'password' && /[\s|]/.test(secret))
    )
      throw Error()
    if (typeof data.url === 'string') {
      destination = data.url
    } else {
      const { host, tls = true, port = tls ? 443 : 18789 } = data
      if (
        'url' in data ||
        typeof host !== 'string' ||
        !host ||
        /[\s@\\/?#%]/.test(host) ||
        typeof tls !== 'boolean' ||
        typeof port !== 'number' ||
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
      )
        throw Error()
      const name = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
      destination = (tls ? 'wss' : 'ws') + '://' + name + ':' + port
    }
  } catch {
    throw Error('Paste a complete OpenClaw setup code.')
  }
  for (const source of [envelope, data])
    if (typeof source.expiresAtMs === 'number' && source.expiresAtMs <= Date.now())
      throw Error('This setup code expired. Get a new code from OpenClaw.')
  const address = openClawAddress(destination)
  const result: Setup = { address, [credential]: data[credential] }
  for (const source of [envelope, data]) {
    if (source.access === 'limited') result.limitedAccess = true
    if (source.tlsFingerprint === undefined) continue
    if (!address.startsWith('wss://')) throw Error('A TLS fingerprint requires a wss:// gateway.')
    const pin = certificatePin(source.tlsFingerprint)
    if (result.tlsFingerprint && result.tlsFingerprint !== pin)
      throw Error('The setup fingerprints do not match.')
    result.tlsFingerprint = pin
  }
  return result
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
