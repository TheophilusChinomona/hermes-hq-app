import { record } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'

export type GatewayReason = { message?: string; kind?: string; key?: string }

/** A short, printable sentence with nothing that looks like a credential in it. */
export function reasonText(value: unknown, limit = 300) {
  if (typeof value !== 'string') return
  const text = maskSecrets(value.slice(0, 4000))
    .replace(/\bAQ\.[\w.-]{16,}/g, '[key]')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ')
    .trim()
  if (!text) return
  return text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text
}

/** Why the gateway refused, from `detail` as a sentence or as an object with a message.
 * Older gateways send neither, so the caller keeps its own wording. */
export function gatewayReason(body: unknown): GatewayReason {
  const { detail } = record(body)
  if (typeof detail === 'string') return { message: reasonText(detail) }
  const row = record(detail)
  return {
    message: reasonText(row.message),
    ...(typeof row.kind === 'string' && /^[a-z_]{1,64}$/.test(row.kind) ? { kind: row.kind } : {}),
    ...(typeof row.key === 'string' && /^[A-Za-z][\w.]{0,127}$/.test(row.key) ? { key: row.key } : {}),
  }
}

/** Read a bounded error body. Anything unreadable is no reason. */
export async function refusal(response: Response): Promise<GatewayReason> {
  const limit = 16384
  if (response.redirected || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {})
    return {}
  }
  const reader = response.body?.getReader()
  if (!reader) return {}
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => {})
        return {}
      }
      parts.push(value)
    }
    return gatewayReason(JSON.parse(Buffer.concat(parts).toString('utf8')))
  } catch {
    return {}
  }
}
