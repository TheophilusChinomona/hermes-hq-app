export const webhookChoices: [string, string][] = [
  ['log', 'Gateway log'],
  ['telegram', 'Telegram'],
  ['discord', 'Discord'],
  ['slack', 'Slack'],
  ['email', 'Email'],
  ['github_comment', 'GitHub comment'],
  ['signal', 'Signal'],
  ['sms', 'SMS'],
  ['whatsapp', 'WhatsApp'],
  ['matrix', 'Matrix'],
  ['mattermost', 'Mattermost'],
  ['bluebubbles', 'BlueBubbles'],
  ['qqbot', 'QQ Bot'],
]

export function validDestination(target: string, destination: string) {
  if (
    !webhookChoices.some(([id]) => id === target) ||
    typeof destination !== 'string' ||
    destination.length > 160
  )
    return false
  if (target === 'log') return !destination
  const pattern =
    target === 'github_comment'
      ? /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}#)[a-z0-9_.-]{1,100}#[1-9][0-9]{0,9}$/i
      : target === 'email'
        ? /^[a-z0-9_.+-]+@[a-z0-9.-]+[.][a-z]{2,63}$/i
        : /^[-+A-Za-z0-9_@.!:#]{1,160}$/i
  return pattern.test(destination)
}
