// Shared with the QR reader in the window. Electron checks a link again when it is opened.
// Match the mobile QR contract. Accept one HTTPS origin, never a command,
// credentials, an arbitrary path, or a second (ambiguous) address.
export function connectAddress(link: string) {
  if (link.length > 1024 || !/^hermes:\/\/connect\/?\?url=[^&#\s]+$/i.test(link)) return
  const address = URL.parse(link)?.searchParams.get('url')
  if (!address || address.length > 300) return
  const match = /^https:\/\/([a-z0-9.-]+)(?::(\d{1,5}))?\/?$/i.exec(address)
  if (
    !match ||
    !match[1].includes('.') ||
    match[1].split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  )
    return
  const url = URL.parse(address)
  if (!url || url.port === '0' || url.hostname !== match[1].toLowerCase()) return
  return url.origin
}
