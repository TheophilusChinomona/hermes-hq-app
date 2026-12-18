export type SSHHost = { host: string; user: string; port: number; dashboard: number }
export type SSHChallenge = {
  id: string
  target: SSHHost
  fingerprint: string
  algorithm: string
  publicKey: string
  keys: { fingerprint: string; algorithm: string }[]
}
export type SSHChoice = {
  id: string
  fingerprint: string
  name: string
  agentKey?: string
  password?: string
  enroll?: boolean
}
export type SSHOps = {
  sshInspect: [SSHHost | { existing: string }, SSHChallenge]
  sshConnect: [SSHChoice, void]
}
export function sshPreviewTarget(raw: string) {
  if (
    typeof raw !== 'string' ||
    !/^http:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d+(?:[/?#]|$)/i.test(raw)
  )
    return
  const url = URL.parse(raw)
  if (url && !url.username && !url.password && +url.port >= 1024 && +url.port <= 65535)
    return { host: url.hostname === '[::1]' ? '::1' : '127.0.0.1', port: +url.port, origin: url.origin }
}
