// The words for a gateway's messaging apps, as the iPhone app's Status & Maintenance says them.
const known: Record<string, string> = {
  whatsapp: 'WhatsApp',
  imessage: 'iMessage',
  sms: 'SMS',
  api_server: 'API Server',
  homeassistant: 'Home Assistant',
  dingtalk: 'DingTalk',
  wecom: 'WeCom',
  bluebubbles: 'BlueBubbles',
  qqbot: 'QQ Bot',
}
export type PlatformStatus = { id: string; state: string; error?: string }
/** A shared gateway can name an app by its Bot: "otto:telegram". */
export function platformName(id: string) {
  const at = id.indexOf(':')
  const app = at < 0 ? id : id.slice(at + 1)
  const name =
    known[app.toLowerCase()] ??
    app
      .split(/[_-]/)
      .filter(Boolean)
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(' ')
  return at < 0 ? name : name + ' · @' + id.slice(0, at)
}
export const platformUp = ({ state, error }: PlatformStatus) =>
  !error && ['connected', 'running', 'ready', 'ok'].includes(state)
export const platformDown = ({ state, error }: PlatformStatus) =>
  !!error || ['error', 'fatal', 'failed', 'crashed', 'startup_failed'].includes(state)
export function platformWords(state: string) {
  if (['connected', 'running', 'ready', 'ok'].includes(state)) return 'Connected'
  if (['connecting', 'starting', 'retrying', 'reconnecting', 'restarting'].includes(state))
    return 'Connecting…'
  if (['disconnected', 'stopped', 'disabled', 'offline'].includes(state)) return 'Disconnected'
  if (['error', 'fatal', 'failed', 'crashed', 'startup_failed'].includes(state)) return 'Error'
  if (!state || state === 'unknown') return '—'
  return state[0].toUpperCase() + state.slice(1).replaceAll('_', ' ')
}
