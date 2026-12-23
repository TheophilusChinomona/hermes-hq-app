import { isIP } from 'node:net'

// Handoff URLs may contain state, PKCE or a short-lived code. Keep them in
// the main process. The UI reviews a canonical hostname before each handoff.
export function authorizationPage(raw: unknown) {
  if (typeof raw !== 'string' || !raw || raw.length > 16384 || /[\s\\\x00-\x1f]/.test(raw))
    throw Error('The sign-in address is invalid.')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw Error('The sign-in address is invalid.')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    isIP(host) ||
    !host.includes('.') ||
    /\.(localhost|internal|local|lan|home|home\.arpa|arpa|ts\.net|onion|invalid|)$/i.test(host)
  )
    throw Error('A public HTTPS sign-in address is required.')
  return { host: url.hostname, url: url.href }
}
export async function openAuthorizationPage(
  page: ReturnType<typeof authorizationPage>,
  expected: string,
  open: (url: string) => Promise<void>,
) {
  if (page.host !== expected) throw Error('The destination changed. Review the sign-in again.')
  try {
    await open(page.url)
  } catch {
    throw Error('Could not open the sign-in page. Check your default browser.')
  }
}
