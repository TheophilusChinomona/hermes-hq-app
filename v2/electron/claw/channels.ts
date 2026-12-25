import { isDeepStrictEqual } from 'node:util'
import { record } from '../../src/shared/identity'
import type { ClawRow } from '../../src/shared/clawTools'
import {
  at,
  count,
  date,
  dated,
  label,
  longField,
  parts,
  pretty,
  rows,
  sentence,
  strings,
  text,
  textField,
  toggle,
  validKey,
  type Data,
  type Values,
} from './fields'
import { body, row, screen, type Page } from './page'
import { changedLists, object, optionalConfig, patch, removedKeys, withRemovals } from './config'
import { jsonValue } from './configEditor'
import { wizard } from './wizard'
import { linkWhatsApp } from './whatsapp'

const setup = (p: Page, channel?: string) =>
  wizard(
    p,
    channel ? 'Set up ' + channel : 'Add channel',
    'wizard.start',
    { flow: 'channels', ...(channel ? { channel } : {}) },
    'Start channel setup on this gateway.',
  )
const loadPairings = (p: Page) => p.call('channels.pairing.list', {}, 'pairing')
async function pairing(p: Page) {
  const data = await loadPairings(p)
  const requests = rows(data.requests)
  const canBootstrap = data.commandOwnerConfigured === false && p.can('channels.pairing.approve', 'admin')
  p.group(
    'Direct message access',
    requests.length
      ? requests.map((item) => {
          const { channel, accountId, requestId } = item
          if (!channel || !accountId || !requestId) return false
          const sender = label(item, 'senderId', 'requestId')
          const account = parts(
            item.channelLabel || sentence(channel),
            item.accountLabel,
            accountId !== 'default' ? accountId : '',
          )
          const decision = (approve: boolean) => {
            const method = 'channels.pairing.' + (approve ? 'approve' : 'dismiss')
            return p.edit(
              approve ? 'Approve sender' : 'Dismiss request',
              method,
              approve
                ? [
                    ...(item.notifySupported
                      ? [
                          toggle(
                            'notify',
                            'Notify the sender',
                            false,
                            'Send a confirmation through this channel.',
                          ),
                        ]
                      : []),
                    ...(canBootstrap
                      ? [
                          toggle(
                            'owner',
                            'Make first command owner',
                            false,
                            'Give this sender permission to run owner commands.',
                          ),
                        ]
                      : []),
                  ]
                : [],
              (approve ? 'Give direct message access to ' : 'Dismiss the request from ') +
                sender +
                ' · ' +
                account,
              async (v) => {
                const current = await loadPairings(p)
                const fresh = rows(current.requests).find(
                  (r) => r.channel === channel && r.accountId === accountId && r.requestId === requestId,
                )
                if (
                  !isDeepStrictEqual(item, fresh) ||
                  (v.owner === 'true' && current.commandOwnerConfigured !== false)
                )
                  throw Error('This request changed. Check the sender and owner again.')
                const result = await p.call(
                  method,
                  {
                    channel,
                    accountId,
                    requestId,
                    ...(approve && item.notifySupported ? { notify: v.notify === 'true' } : {}),
                    ...(approve && v.owner === 'true' ? { bootstrapCommandOwner: true } : {}),
                  },
                  v.owner === 'true' ? 'admin' : 'pairing',
                  30000,
                )
                return !approve
                  ? 'Request dismissed. The sender can request access again.'
                  : parts(
                      'Access approved.',
                      result.notification === 'failed'
                        ? 'Notification failed.'
                        : result.notification === 'sent'
                          ? 'Sender notified.'
                          : '',
                      result.commandOwnerBootstrap === 'unavailable'
                        ? 'Command owner could not be set.'
                        : result.commandOwnerBootstrap === 'configured'
                          ? 'Command owner set.'
                          : '',
                    )
              },
              { grant: 'pairing', danger: !approve, sensitive: true },
            )
          }
          return row(
            sender,
            parts(
              item.senderLabel,
              account,
              date(item.createdAt),
              dated('Expires', item.expiresAt),
              Object.values(record(item.metadata)).map(text).join(' · '),
            ),
            decision(true),
            decision(false),
          )
        })
      : [row('No pending requests')],
  )
}
const reached = (d: Data): ClawRow['status'] =>
  d.lastError ? { label: 'Problem', tone: 'bad' }
    : d.enabled === false ? { label: 'Off' }
    : d.connected ? { label: 'Connected', tone: 'good' }
    : d.running ? { label: 'Running', tone: 'good' }
    : d.linked ? { label: 'Linked', tone: 'good' }
    : d.configured ? { label: 'Stopped', tone: 'wait' }
    : { label: 'Not set up' }
const state = (d: Data) =>
  parts(
    d.enabled === false
      ? 'Disabled'
      : d.connected
        ? 'Connected'
        : d.running
          ? 'Running'
          : d.linked
            ? 'Linked'
            : d.configured
              ? 'Stopped'
              : 'Not configured',
    d.healthState,
    d.lastError,
  )
const getAccounts = (d: Data, channel: string) =>
  rows(record(d.channelAccounts)[channel]).filter((item) => label(item, 'accountId', 'id'))
function account(p: Page, channel: string, d: Data, id = '') {
  const target = { channel, ...(id ? { accountId: id } : {}) }
  const title = label(d, 'name', 'label') || id || channel
  const who = parts(channel, id)
  const running = !!d.running
  const change = running ? 'stop' : 'start'
  const probe = record(d.probe)
  return row(
    title,
    parts(
      state(d),
      label(d, 'phoneNumber', 'e164', 'selfE164'),
      d.botUsername ?? at(d, 'probe', 'bot', 'username'),
      d.dmPolicy,
      d.mode,
      probe.ok === true ? 'Connected' : probe.ok === false ? 'Check failed' : '',
      probe.status,
      probe.error,
      probe.message,
      date(d.lastInboundAt),
    ),
    (d.configured !== false || running) &&
      p.operation(
        running ? 'Stop channel' : 'Start channel',
        'channels.' + change,
        [],
        (running ? 'Stop receiving messages on ' : 'Connect ') + who + '.',
        target,
        {
          danger: running,
          sensitive: true,
          done: (res) => {
            if ((running ? res.stopped : res.started) === false)
              throw Error('OpenClaw could not ' + change + ' this channel. Check its status.')
            return running ? 'Channel stopped.' : 'Channel started.'
          },
        },
      ),
    (d.linked === true || d.configured === true) &&
      p.operation(
        'Log out',
        'channels.logout',
        [],
        'Disconnect and clear saved credentials for ' + who + '.',
        target,
        {
          danger: true,
          done: (res) =>
            res.cleared === true
              ? 'Channel credentials cleared.'
              : 'Logout ran. The gateway did not confirm that credentials were cleared.',
        },
      ),
    channel === 'whatsapp' && linkWhatsApp(p, id, !!d.linked, running),
    p.link(
      'Account diagnostics',
      screen(title, (page) => page.group('Account details', [body(who, pretty(d))])),
    ),
  )
}
const probes = (p: Page, channel?: string) =>
  p.operation(
    channel ? 'Check channel' : 'Check all channels',
    'channels.status',
    [],
    'Contact ' + (channel || 'all configured channel providers') + ' to check connectivity.',
    { probe: true, timeoutMs: 30000, ...(channel ? { channel } : {}) },
    {
      grant: 'write',
      timeout: 45000,
      done: (res) => ({
        notice: 'Channel check finished.',
        next: screen('Check results', (page) => {
          page.group(
            'Connection checks',
            ids(res).map((id) =>
              body(
                title(res, id),
                pretty({ summary: record(res.channels)[id], accounts: getAccounts(res, id) }),
              ),
            ),
          )
          issues(page, res)
        }),
      }),
    },
  )
const ids = (d: Data) =>
  [
    ...new Set([
      ...strings(d.channelOrder),
      ...Object.keys(record(d.channels)),
      ...Object.keys(record(d.channelAccounts)),
      ...rows(d.channelMeta).map((ch) => text(ch.id)),
    ]),
  ].filter(validKey)
const title = (d: Data, id: string) =>
  text(record(d.channelLabels)[id] ?? rows(d.channelMeta).find((m) => m.id === id)?.label) || id
function issues(p: Page, d: Data, id?: string) {
  p.group(
    'Connection issues',
    rows(d.statusIssues)
      .filter((item) => !id || item.channel === id)
      .map((item) => row(parts(title(d, text(item.channel)), item.accountId, sentence(item.kind)), parts(item.message, item.fix))),
  )
}
function configView(channel: string) {
  return screen('Channel configuration', async (page) => {
    const base = await optionalConfig(page)
    if (!base) throw Error('Check your access to channel settings.')
    const current = at(base.value, 'channels', channel) ?? {}
    const value = pretty(current)
    const full =
      value === JSON.stringify(current, null, 2) && !/__openclaw_redacted__|\[redacted\]/i.test(value)
    const edited = (v: Values) => {
      const next = jsonValue(v.data)
      const changes = object(next) ? record(full ? withRemovals(current, next) : next) : {}
      if (!Object.keys(changes).length) throw Error('Enter a JSON object with fields to update.')
      return { channels: { [channel]: changes } }
    }
    page.group(channel, [
      body(
        'Current settings',
        value,
        patch(
          page,
          base,
          'Edit channel settings',
          'Apply these changes to ' + channel + '.',
          [
            longField(
              'data',
              'Settings JSON',
              full ? value : '{}',
              false,
              full
                ? 'Delete a field or use null to remove it. Leave protected values out.'
                : 'Only supplied fields change. Use null to remove a field. Leave protected values out.',
              128000,
            ),
          ],
          edited,
          (v) => changedLists(base.value, edited(v), false),
          true,
          (v) => (full ? removedKeys(current, jsonValue(v.data), 'channels.' + channel) : []),
        ),
      ),
    ])
    await page.part('Schema', async () => {
      const lookup = await page.optional('config.schema.lookup', { path: 'channels.' + channel }, 'admin')
      if (lookup) page.group('Schema', [body('Available settings', pretty(lookup))])
    })
  })
}
const profileFields = [
  ['name', 'Name'],
  ['displayName', 'Display name'],
  ['about', 'About'],
  ['picture', 'Photo URL'],
  ['banner', 'Banner URL'],
  ['website', 'Website'],
  ['nip05', 'NIP-05 address'],
  ['lud16', 'Lightning address'],
]
function nostr(p: Page, accountId: string, source: Data = {}) {
  if (!p.host.nostr || !accountId) return
  p.group('Nostr profile', [
    row(
      accountId,
      'Manage your public Nostr profile.',
      p.edit(
        'Publish profile',
        'channels.status',
        profileFields.map(([k, title]) =>
          k === 'about' ? longField(k, title, source[k], true) : textField(k, title, source[k], true),
        ),
        'Publish your public Nostr profile for ' + accountId + ' to the configured relays.',
        async (v) => {
          const fields = Object.fromEntries(Object.entries(v).filter(([, val]) => val.trim()))
          if (!Object.keys(fields).length) throw Error('Enter profile information first.')
          await p.host.nostr!(accountId, fields, p.signal)
          return 'Nostr profile saved.'
        },
        { sensitive: true },
      ),
      p.edit(
        'Import from relays',
        'channels.status',
        [],
        'Import and merge the relay profile for ' + accountId + '.',
        async () => {
          const data = await p.host.nostr!(accountId, undefined, p.signal)
          const current = record(data.merged ?? data.imported)
          return {
            notice: 'Profile imported.',
            next: screen('Imported profile', (page) => {
              nostr(page, accountId, current)
              page.group('Relay details', [body('Profile', pretty(current))])
            }),
          }
        },
        { sensitive: true },
      ),
    ),
  ])
}
const load = async (p: Page) => p.call('channels.status', { probe: false })
function channelPage(channel: string, name: string) {
  return screen(name, async (p) => {
    const data = await load(p)
    if (!ids(data).includes(channel)) throw Error('This channel is no longer available.')
    const summary = record(record(data.channels)[channel]),
      accounts = getAccounts(data, channel)
    const defaultId = text(record(data.channelDefaultAccountId)[channel])
    p.group('Channel', [
      row(
        name,
        parts(state(summary), defaultId ? 'Default account · ' + defaultId : ''),
        setup(p, channel),
        probes(p, channel),
        p.can('config.get', 'admin') && p.link('Configuration', configView(channel)),
      ),
    ])
    issues(p, data, channel)
    p.group('Accounts', [
      account(p, channel, summary),
      ...accounts.map((a) => account(p, channel, a, label(a, 'accountId', 'id'))),
    ])
    if (channel === 'nostr')
      for (const id of new Set([defaultId, ...accounts.map((a) => label(a, 'accountId', 'id'))])) nostr(p, id)
  })
}
export async function channelManager(p: Page) {
  if (p.can('channels.pairing.list', 'pairing')) await p.part('Message requests', () => pairing(p))
  p.group('Channels', [row('Channel setup', 'Manage the gateway’s messaging accounts.', setup(p), probes(p))])
  if (p.can('channels.status'))
    await p.part('Accounts', async () => {
      const data = await load(p)
      issues(p, data)
      p.group(
        'Connected services',
        ids(data).map((channel) => {
          const name = title(data, channel)
          const accounts = getAccounts(data, channel)
          const summary = record(record(data.channels)[channel])
          const current = { ...accounts[0], ...summary }
          return { ...row(
            name,
            parts(
              accounts.length ? count(accounts.length, 'account') : '',
              record(data.channelDetailLabels)[channel],
              current.healthState && !['ok', 'healthy', 'connected'].includes(text(current.healthState)) ? sentence(current.healthState) : '',
              current.lastError,
            ),
            p.link('Manage ' + name, channelPage(channel, name)),
          ), status: reached(current) }
        }),
      )
    })
}
