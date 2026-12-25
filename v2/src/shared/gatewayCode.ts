import { connectAddress } from './connectLink'
import { errorText } from './identity'
import { openClawAddress, openClawSetup } from './openClaw'

export type GatewayCode =
  /** `link`: HQ Connect made it, so it is a Hermes for certain. A bare address could be either. */
  | { kind: 'hermes'; address: string; link?: true }
  /** The whole setup code. It is decoded and checked again before anything connects. */
  | { kind: 'openclaw'; setup: string }
  | { kind: 'openclaw'; address: string }

export const codeErrors = {
  image: 'Couldn’t read the selected image.',
  none: 'No QR code found in that image.',
  expired: 'This setup code expired. Get a new code with /pair qr or openclaw qr.',
  insecure:
    'This setup code uses an unencrypted ws:// address on a public host. Use wss://, a local network address, or generate a fresh code with /pair qr.',
  openClaw:
    'That isn’t an OpenClaw setup code. Run /pair qr in your OpenClaw chat or openclaw qr in your terminal.',
  gateway: 'That QR code isn’t for a gateway. Use the one HQ Connect, /pair qr or openclaw qr shows.',
}

/** What a gateway's QR code says: HQ Connect's link, an OpenClaw setup code, or a plain address. */
export function gatewayCode(raw: string): GatewayCode {
  const text = raw.trim()
  const linked = connectAddress(text)
  if (linked) return { kind: 'hermes', address: linked, link: true }
  try {
    openClawSetup(text)
    return { kind: 'openclaw', setup: text }
  } catch (error) {
    const reason = errorText(error)
    if (/expired/.test(reason)) throw Error(codeErrors.expired)
    if (/public OpenClaw gateway/.test(reason)) throw Error(codeErrors.insecure)
  }
  if (/^wss?:\/\//i.test(text)) {
    try {
      return { kind: 'openclaw', address: openClawAddress(text) }
    } catch (error) {
      throw Error(/public OpenClaw gateway/.test(errorText(error)) ? codeErrors.insecure : codeErrors.gateway)
    }
  }
  const url = /^https:\/\/[^\s?#@\\]+$/i.test(text) && text.length <= 2048 ? URL.parse(text) : null
  if (url) return { kind: 'hermes', address: url.href.replace(/\/$/, '') }
  throw Error(codeErrors.gateway)
}

/** An image can hold several codes. The first usable one wins, and the most telling refusal is shown. */
export function firstGatewayCode(
  texts: string[],
  accept: (code: GatewayCode) => string | void,
): string | undefined {
  if (!texts.length) return codeErrors.none
  let refused = ''
  for (const text of texts) {
    try {
      const refusal = accept(gatewayCode(text))
      if (!refusal) return
      refused ||= refusal
    } catch (error) {
      const reason = errorText(error)
      if (!refused || reason !== codeErrors.gateway) refused = reason
    }
  }
  return refused
}
