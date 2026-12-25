const privateNameSuffixes = ['.local', '.lan', '.internal', '.home.arpa', '.ts.net']
const validDnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * Plain `http://` / `ws://` is allowed ONLY for networks the user controls:
 * loopback, RFC 1918, link-local, IPv6 ULA, Tailscale (`100.64/10`, `*.ts.net`),
 * and private LAN DNS suffixes (`.local`, `.lan`, `.internal`, `.home.arpa`).
 * Public domains and single-label hostnames (other than `localhost`) remain HTTPS-only.
 */
export function isPrivateCleartextHost(rawHost: string): boolean {
  const host = rawHost
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/\.$/, '')
  if (!host) return false
  if (host === 'localhost' || host === '::1') return true
  if (host.includes(':')) {
    if (!URL.parse('http://[' + host + ']')) return false
    const head = host.split(':')[0] || '0'
    if (!/^[0-9a-f]{1,4}$/.test(head)) return false
    const first = Number.parseInt(head, 16)
    return (first & 0xffc0) === 0xfe80 || (first & 0xfe00) === 0xfc00
  }
  const parts = host.split('.')
  if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p))) {
    const n = parts.map(Number)
    if (n.some((octet) => octet > 255)) return false
    return (
      n[0] === 127 ||
      n[0] === 10 ||
      (n[0] === 172 && (n[1] & 0xf0) === 16) ||
      (n[0] === 192 && n[1] === 168) ||
      (n[0] === 169 && n[1] === 254) ||
      (n[0] === 100 && (n[1] & 0xc0) === 64)
    )
  }
  if (/^[\d.]+$/.test(host)) return false
  if (host.startsWith('.') || host.includes('..') || !parts.every((label) => validDnsLabel.test(label)))
    return false
  return privateNameSuffixes.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)
}
