import { record } from '../../src/shared/identity'
import { sideLimit, selectionLimit } from '../../src/shared/clawSide'
import { at, date, label, longField, parts, rows, safe, text, type Data } from './fields'
import { body, row, screen, type Page } from './page'
import { agentOf, keyOf, openChat, sessionOf, sessionTitle } from './sessions'
import { checkSessionReply, current } from './sessionCatalog'
import { ClawSideChats } from '../clawSide'
import { bytes } from './systems'

export function companion(s: Data, local = new ClawSideChats()) {
  const sid = keyOf(s),
    profile = agentOf(s)
  return screen('Side Chat', async (p) => {
    const chats = p.wire.sideChats || local
    const wire = {
      read: p.can('sessions.companion.state') || p.can('sessions.companion.ask'),
      write: p.can('sessions.companion.ask', 'write') || p.can('sessions.companion.reset', 'write'),
      current: () => p.wire.valid() && !p.signal.aborted,
      supports: (method: string) => p.can(method, method.endsWith('.state') ? 'read' : 'write'),
      request: async (method: string, args: Data, timeout: number) => {
        if (!method.endsWith('.state')) await current(p, sid, s, true)
        const result = await p.call(method, args, method.endsWith('.state') ? 'read' : 'write', timeout)
        checkSessionReply(result, sid)
        return result
      },
    }
    const scope = { profile, sid }
    const result = await chats.run({ ...scope, action: 'history' }, wire)
    p.group(sessionTitle(s), [
      row(
        'Side Chat',
        result.notice || 'Ask about this session without posting to the conversation.',
        result.canAsk &&
          p.edit(
            'Ask a question',
            'sessions.companion.ask',
            [
              longField('question', 'Question', '', false, undefined, sideLimit),
              longField('quote', 'Quoted passage', '', true, undefined, selectionLimit),
            ],
            'Ask a separate question about ' + sessionTitle(s) + '.',
            async (v) => {
              const reply = await chats.run(
                { ...scope, action: 'ask', question: v.question, selection: v.quote },
                wire,
              )
              return reply.turns.at(-1)?.error || 'Side question answered.'
            },
            { grant: 'write' },
          ),
        result.canClear &&
          !!result.turns.length &&
          p.edit(
            'Clear side chat',
            'sessions.companion.reset',
            [],
            'Clear the side questions and answers for ' +
              sessionTitle(s) +
              '. The main conversation stays intact.',
            async () => {
              await chats.run({ ...scope, action: 'clear', revision: result.revision }, wire)
              return 'Side chat cleared.'
            },
            { grant: 'write', danger: true },
          ),
      ),
      ...result.turns
        .slice()
        .reverse()
        .map((t) =>
          body(
            t.question,
            t.answer || t.error || 'Waiting for the gateway',
            !!t.error &&
              p.edit(
                'Retry question',
                'sessions.companion.ask',
                [],
                'Retry this side question.',
                async () => {
                  const reply = await chats.run({ ...scope, action: 'retry', id: t.id }, wire)
                  return reply.turns.find((d) => d.id === t.id)?.error || 'Question answered.'
                },
                { grant: 'write' },
              ),
          ),
        ),
    ])
  })
}

async function turns(p: Page, sessionKey: string) {
  const data = await p.call('chat.history', { sessionKey, limit: 100 })
  checkSessionReply(data, sessionKey)
  return rows(data.messages)
    .filter(
      (m) =>
        ['user', 'human'].includes(text(m.role).toLowerCase()) &&
        m.display !== false &&
        at(m, '__openclaw', 'silentTurnActivity') !== true,
    )
    .map((m) => {
      const id = text(at(m, '__openclaw', 'id')) || label(m, 'entryId', 'id')
      const content = Array.isArray(m.content)
        ? rows(m.content)
            .filter((c) => !c.type || c.type === 'text' || c.type === 'input_text')
            .map((c) => text(c.text))
            .join(' ')
        : label(m, 'content', 'text')
      return {
        id,
        content: safe(content.trim(), 500) || 'Attachment',
        time: date(m.timestamp ?? m.ts ?? m.createdAt),
      }
    })
    .filter((m) => m.id && !m.id.startsWith('pending:'))
    .reverse()
}
async function leaves(p: Page, sessionKey: string) {
  const result = await p.call('sessions.branches.list', { sessionKey })
  checkSessionReply(result, sessionKey)
  return rows(result.branches).filter((b) => !!text(b.leafEntryId))
}
export function sessionHistory(s: Data) {
  const sessionKey = keyOf(s)
  return screen('Branches and history', async (p) => {
    if (p.can('sessions.branches.list'))
      await p.part('Branches', async () => {
        const list = await leaves(p, sessionKey)
        p.group(
          'Branches',
          list.length
            ? list.map((d) => {
                const name = text(d.headline) || 'Untitled branch'
                return row(
                  name,
                  parts(d.active ? 'Current' : '', (d.messageCount ?? 0) + ' messages'),
                  !d.active &&
                    p.edit(
                      'Switch branch',
                      'sessions.branches.switch',
                      [],
                      'Switch ' + sessionTitle(s) + ' to ' + name + '.',
                      async () => {
                        await current(p, sessionKey, s, true)
                        const fresh = await leaves(p, sessionKey)
                        if (
                          !fresh.some(
                            (item) =>
                              item.leafEntryId === d.leafEntryId &&
                              !item.active &&
                              item.headline === d.headline,
                          ) ||
                          fresh.find((b) => b.active)?.leafEntryId !== list.find((b) => b.active)?.leafEntryId
                        )
                          throw Error('The active branch changed. Refresh the session history.')
                        await p.call(
                          'sessions.branches.switch',
                          { sessionKey, leafEntryId: d.leafEntryId },
                          'admin',
                        )
                        p.wire.changedSession?.(sessionKey, 'history')
                        return 'Branch switched.'
                      },
                      { sensitive: true },
                    ),
                )
              })
            : [row('No branches')],
        )
      })
    if (!p.can('chat.history')) return
    await p.part('User messages', async () => {
      const list = await turns(p, sessionKey)
      p.group(
        'Persisted user messages',
        list.length
          ? list.map((m) => {
              const change = (fork: boolean) => {
                const method = fork ? 'sessions.fork' : 'sessions.rewind'
                const grant = fork ? 'write' : 'admin'
                return p.edit(
                  fork ? 'Fork here' : 'Rewind here',
                  method,
                  [],
                  (fork
                    ? 'Create a new conversation before this message in '
                    : 'Rewind and replace the current conversation before this message in ') +
                    sessionTitle(s) +
                    '? ' +
                    m.content,
                  async () => {
                    await current(p, sessionKey, s, true)
                    const latest = await turns(p, sessionKey)
                    if (
                      !latest.some((t) => t.id === m.id && t.content === m.content) ||
                      (!fork && JSON.stringify(list) !== JSON.stringify(latest))
                    )
                      throw Error('The conversation changed. Review its latest messages first.')
                    const reply = await p.call(method, { sessionKey, entryId: m.id }, grant)
                    checkSessionReply(reply, sessionKey, fork)
                    const key = fork ? keyOf(reply) : sessionKey
                    if (!sessionOf(key, agentOf(s)) || (fork && key === sessionKey))
                      throw Error(
                        'The gateway did not identify a new conversation. Check your sessions before retrying.',
                      )
                    p.wire.changedSession?.(key, fork ? 'new' : 'history', fork ? sessionKey : undefined)
                    const editor = safe(reply.editorText, 160000)
                    const count = Array.isArray(reply.editorAttachments) ? reply.editorAttachments.length : 0
                    return {
                      notice: fork ? 'Session forked.' : 'Session rewound.',
                      next: screen('Restored message', (next) => {
                        next.group('Conversation', [
                          row(
                            key,
                            parts(
                              count ? count + ' attachments returned' : '',
                              'Your local draft is unchanged.',
                            ),
                            openChat(next, { key }, method),
                          ),
                          !!editor &&
                            body(
                              'Returned draft',
                              editor,
                              next.host.copy &&
                                next.edit(
                                  'Copy text',
                                  method,
                                  [],
                                  'Copy the returned text to this Mac.',
                                  async () => {
                                    await next.host.copy!(editor)
                                    return 'Text copied.'
                                  },
                                  { grant: 'write' },
                                ),
                            ),
                        ])
                      }),
                    }
                  },
                  { grant, danger: !fork },
                )
              }
              return row(m.content, m.time, change(true), change(false))
            })
          : [row('No persisted user messages')],
      )
    })
  })
}

export async function sessionStorage(p: Page) {
  const result = await p.call('sessions.storage.status')
  const maintenance = record(result.maintenance)
  const agents = rows(result.agents)
  const sum = (key: string) => agents.reduce((n, d) => n + Number(d[key] || 0), 0)
  const archives = sum('archiveBytes') + sum('embeddedArchiveBytes')
  const wal = sum('walBytes')
  if (maintenance.running) p.refreshAfter = 5000
  p.group('Transcripts', [
    row(
      bytes(sum('databaseBytes') + wal + archives) + ' total',
      parts(
        bytes(archives) + ' archived',
        bytes(wal) + ' write-ahead log',
        sum('hotTranscripts') + ' active',
        sum('coldTranscripts') + ' cold',
      ),
    ),
    row(
      maintenance.running ? 'Maintenance running' : 'Storage maintenance',
      parts(
        maintenance.lastCompletedAt ? 'Last completed ' + date(maintenance.lastCompletedAt) : '',
        maintenance.lastError,
        maintenance.archivedTranscripts != null ? maintenance.archivedTranscripts + ' archived' : '',
      ),
      !maintenance.running &&
        p.edit(
          'Run maintenance',
          'sessions.storage.run',
          [],
          'Run transcript maintenance across the gateway. Older conversations may move to archive storage.',
          async () => {
            if (at(await p.call('sessions.storage.status'), 'maintenance', 'running'))
              throw Error('Maintenance is already running.')
            await p.call('sessions.storage.run', {}, 'admin', 45000)
            return 'Storage maintenance requested.'
          },
          { sensitive: true },
        ),
    ),
  ])
  p.group(
    'Agents',
    agents.map((a) =>
      row(
        label(a, 'name', 'agentId', 'id'),
        parts(
          bytes(a.databaseBytes),
          (a.hotTranscripts ?? 0) + ' active',
          (a.coldTranscripts ?? 0) + ' cold',
        ),
      ),
    ),
  )
}
