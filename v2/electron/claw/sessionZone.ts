import { record } from '../../src/shared/identity'
import type { ClawFacts, ClawZone } from '../../src/shared/clawSessionList'
import { archived, sessionGroup, wake } from './sessionCatalog'
import { label, safe, text, type Data } from './fields'

const app = new Set(['webchat', 'ui', 'gateway', 'cli', 'main', 'desktop', 'tui'])
const messaging = new Set([
  'telegram',
  'discord',
  'slack',
  'mattermost',
  'matrix',
  'signal',
  'whatsapp',
  'bluebubbles',
  'photon',
  'homeassistant',
  'email',
  'sms',
  'webhook',
  'api_server',
  'weixin',
  'wecom',
  'qqbot',
  'yuanbao',
  'dingtalk',
  'feishu',
  'imessage',
  'googlechat',
  'nostr',
  'wechat',
])

// The kind of a chat, read the way the iPhone app reads it.
export function sessionZone(row: Data, key: string): ClawZone {
  const kind = text(row.kind).toLowerCase()
  const low = key.toLowerCase()
  const tree = record(row.worktree)
  if (
    ['coding', 'acp', 'cli'].includes(kind) ||
    [':acp:', ':codex:', ':claude:'].some((part) => low.includes(part)) ||
    [row.worktreePath, tree.path, tree.branch, row.execNode, row.harness].some((value) => text(value))
  )
    return 'coding'
  if (
    ['group', 'room', 'channel'].includes(kind) ||
    low.includes(':group:') ||
    low.includes(':room:') ||
    text(row.room)
  )
    return 'groups'
  // OpenClaw calls every one-to-one chat direct, the app's own too, so only the channel tells them apart.
  const parts = low.split(':')
  if (parts.length >= 5 && parts[0] === 'agent' && ['direct', 'dm'].includes(parts[3]) && !app.has(parts[2]))
    return 'messages'
  const channel = (text(row.channel) || text(record(row.origin).provider)).trim().toLowerCase()
  return messaging.has(channel) ? 'messages' : 'other'
}

export function sessionFacts(row: Data, key: string): ClawFacts {
  const tree = record(row.worktree)
  const wakeAt = archived(row) ? 0 : wake(row)
  const parent = label(row, 'parentSessionKey', 'spawnedBy', 'forkedFrom', 'forkedFromSessionKey', 'forkOf')
  const facts = {
    group: safe(sessionGroup(row), 128),
    repo: safe(
      text(row.repoName) ||
        text(tree.repo) ||
        (label(row, 'worktreePath') || text(tree.path) || label(row, 'cwd', 'workspace'))
          .split('/')
          .filter(Boolean)
          .at(-1),
      200,
    ),
    branch: safe(label(row, 'branch') || text(tree.branch), 200),
    host: safe(label(row, 'nodeHost', 'execNode'), 200),
    wakeAt,
    parent: parent !== key && safe(parent, 512) === parent ? parent : '',
  }
  return {
    zone: sessionZone(row, key),
    ...Object.fromEntries(Object.entries(facts).filter(([, value]) => value)),
  }
}
