import { randomUUID } from 'node:crypto'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type {
  CanonicalSnapshot,
  CommandDispatchResult,
  CommandsCatalogResult,
  SlashExecResult,
} from '../vendor/hermes/gateway-contract.generated'
import {
  commandInput,
  commandRefusal,
  queueHoldWarning,
  reasoningCommand,
  resolveCommand,
  type CommandReply,
  type CommandRequest,
} from '../src/shared/hermesCommands'
import { errorText, record, string } from '../src/shared/identity'
import { fileRoute, needsReview, noFiles, reviewAgents, runsWhileBusy } from '../src/shared/commandPlan'
import { commandFiles, filesRefusal, type StageCommandFiles } from './commandFiles'
import type { CommandHistory } from './commandHistory'

type Client = Pick<GatewayClient, 'request'>
type Connection = {
  client: (profile: string) => Client
  current: (profile: string, sid: string, client: Client) => boolean
  snapshot: (profile: string, sid: string) => Promise<CanonicalSnapshot>
  history: () => CommandHistory
  stage?: StageCommandFiles
}
const stale = 'The chat or command changed. Reopen the command and review it.'
const refused = 'This command isn’t available in the current conversation.'
const failures = /^(error|failed|rejected|refused|denied|invalid|blocked)$/i
const timeout = /(?:time.?out|timed out|disconnected|closed|socket|connection lost)/i
const text = (value: unknown) => string(value).trim().slice(0, 150000)
const join = (...values: unknown[]) => values.map(text).filter(Boolean).join('\n\n').slice(0, 150000)

type Prepared = {
  profile: string
  sid: string
  client: Client
  command: string
  name: string
  body: string
  goalResume?: string
  time: number
  input?: string
}

export class HermesCommands {
  private prepared = new Map<string, Prepared>()
  constructor(private connection: Connection) {}
  clear(profile?: string) {
    for (const [key, row] of this.prepared) if (!profile || row.profile === profile) this.prepared.delete(key)
  }
  private check(profile: string, sid: string, client: Client) {
    if (!this.connection.current(profile, sid, client)) throw Error(stale)
  }
  private async resolve(profile: string, sid: string, command: string, expected?: string) {
    const parsed = typeof command === 'string' && commandInput(command)
    if (!parsed || command.length > 32000 || parsed.word === '/') throw Error('Choose a Hermes chat command.')
    const client = this.connection.client(profile)
    this.check(profile, sid, client)
    const catalog = await client.request<CommandsCatalogResult>('commands.catalog', { session_id: sid })
    this.check(profile, sid, client)
    const match = resolveCommand(catalog, parsed.word)
    const reason = commandRefusal(catalog, match, parsed.arg)
    if (reason) throw Error(reason)
    if (expected !== undefined && match.name !== expected) throw Error(stale)
    return { client, catalog, match, arg: parsed.arg }
  }
  async verifyAccess(profile: string, sid: string, command: string) {
    const { arg } = await this.resolve(profile, sid, command, 'yolo')
    if (arg === 'status') throw Error(refused)
    return arg
  }
  async expand(profile: string, sid: string, command: string, id: string, token?: string) {
    const { client, match, arg } = await this.resolve(profile, sid, command)
    if (token !== undefined) {
      const item = this.prepared.get(token)
      if (
        !item ||
        item.profile !== profile ||
        item.sid !== sid ||
        item.command !== command ||
        item.name !== match.name ||
        item.client !== client ||
        item.time + 300000 < Date.now() ||
        (item.input && item.input !== id)
      )
        throw Error('This review expired. Open the command again.')
      item.input = id
      return { body: item.body, goalResume: item.goalResume }
    }
    if (match.kind !== 'skill' && match.kind !== 'prompt') throw Error(refused)
    const result = await client.request<CommandDispatchResult>(
      'command.dispatch',
      { session_id: sid, name: match.name, arg },
      45000,
    )
    this.check(profile, sid, client)
    if (
      !['skill', 'send'].includes(result.type) ||
      failures.test(string(result.status)) ||
      !string(result.message).trim()
    )
      throw Error('Hermes could not prepare this command as a message.')
    return { body: string(result.message) }
  }
  private directive(
    q: CommandRequest,
    client: Client,
    arg: string,
    catalog: CommandsCatalogResult,
    result: SlashExecResult,
  ): CommandReply {
    const notice = join(result.notice, result.warning)
    if (failures.test(string(result.status)) || string(result.type) === 'error')
      throw Error(join(result.output, notice) || 'Hermes refused this command.')
    if (result.type === 'alias') {
      const target = text(result.target).replace(/^\//, '')
      if (!target || /[\r\n]/.test(target)) throw Error('This command has an invalid alias.')
      const command = '/' + target + (arg ? ' ' + arg : '')
      const parsed = commandInput(command)
      if (!parsed || command.length > 32000) throw Error('This command has an invalid alias.')
      const match = resolveCommand(catalog, parsed.word)
      if (match.name === q.name) throw Error('This command has a circular alias.')
      const refusal = commandRefusal(catalog, match, parsed.arg)
      if (refusal) throw Error(refusal)
      // A plugin cannot confirm a second action, including a policy change.
      return { kind: 'alias', command }
    }
    if (result.type === 'prefill') {
      const draft = string(result.message)
      if (!draft.trim() || draft.length > 100000) throw Error('Hermes returned an invalid draft.')
      return { kind: 'prefill', draft, notice }
    }
    if (result.type === 'skill' || result.type === 'send') {
      const body = string(result.message)
      if (!body.trim() || body.length > 2000000) throw Error('Hermes returned an invalid message.')
      const token = randomUUID()
      this.prepared.set(token, {
        profile: q.profile,
        sid: q.sid,
        client,
        command: q.command,
        name: q.name,
        body,
        goalResume: q.name === 'goal' ? result.goal_resume ?? undefined : undefined,
        time: Date.now(),
      })
      for (const [key, item] of this.prepared)
        if (this.prepared.size > 12 || item.time + 300000 < Date.now()) this.prepared.delete(key)
      // Only the invocation and a short-lived reference cross the renderer boundary.
      return { kind: 'message', command: q.command, token, notice }
    }
    if (result.type && result.type !== 'exec' && result.type !== 'plugin') throw Error(refused)
    const output = join(notice, result.output || result.display)
    if (!output && result.type == null && result.output == null)
      throw Error('Hermes did not confirm this command.')
    return { kind: 'output', text: output || 'Completed.' }
  }
  async run(q: CommandRequest): Promise<CommandReply> {
    const { profile, sid, command, name } = q
    const { client, match, catalog, arg } = await this.resolve(profile, sid, command, name)
    const files = q.files ?? []
    const route = files.length ? fileRoute(match, arg) : undefined
    if (files.length && !route) throw Error(noFiles(name))
    const busy = runsWhileBusy(match, arg)
    if (
      typeof name !== 'string' ||
      (!['report', 'plugin', 'quick'].includes(match.kind) &&
        !['tools', 'reload', 'btw', 'bg', 'reasoning', 'stop'].includes(name))
    )
      throw Error(refused)
    const side = name === 'btw' || name === 'bg'
    if (side && !arg) throw Error('Write a question or task before sending.')
    const mutates =
      needsReview(name, arg) ||
      match.kind === 'quick' ||
      match.kind === 'plugin'
    if (mutates && q.reviewed !== true) throw Error('Review this command first.')
    let running = false
    if (mutates || !busy) {
      const snap = await this.connection.snapshot(profile, sid)
      this.check(profile, sid, client)
      running = snap.running
      if (
        snap.info.archived ||
        (!busy &&
          (snap.running || snap.pending?.length || snap.prompts?.length || snap.open_requests?.length)) ||
        (mutates && (snap.revision !== q.revision || snap.execution_generation !== q.generation))
      )
        throw Error(stale)
    }
    const history = this.connection.history()
    const id = history.start(profile, sid, command, side ? name : 'report')
    // A goal's own turn carries its files when the prepared message is sent.
    const carried = async (body: string) => {
      if (route !== 'side' && route !== 'agent') return { text: body }
      if (!this.connection.stage) throw Error(noFiles(name))
      const staged = commandFiles(body, await this.connection.stage(client as GatewayClient, profile, sid, files))
      this.check(profile, sid, client)
      return staged
    }
    const attached = async <T>(work: () => Promise<T>) => {
      try { return await work() }
      catch (error) {
        const refusal = files.length ? filesRefusal(error, name) : undefined
        throw refusal ? Error(refusal) : error
      }
    }
    try {
      const scope = { session_id: sid }
      if (side) {
        const body = await carried(arg)
        const result = record(
          await attached(() => client.request(
            name === 'btw' ? 'prompt.btw' : 'prompt.background',
            { ...scope, ...body },
            45000,
          )),
        )
        this.check(profile, sid, client)
        if (failures.test(string(result.status)) || !text(result.task_id))
          throw Error(text(result.error) || 'Hermes refused this task.')
        history.accept(id, text(result.task_id))
        return {
          kind: 'output',
          text: name === 'btw' ? 'Side question accepted.' : 'Background task accepted.',
          ...(files.length ? { filesUsed: true } : {}),
        }
      }
      let reply: CommandReply
      if (name === 'stop') {
        if (!Number.isSafeInteger(q.generation) || !Number.isSafeInteger(q.revision)) throw Error(stale)
        const lines: string[] = []
        if (running) {
          const stopped = await client.request('session.interrupt', {
            ...scope,
            execution_generation: q.generation,
            hold_queue: true,
          })
          this.check(profile, sid, client)
          lines.push('Stop requested for this reply.')
          if (record(stopped).hold_stored === false) lines.push(queueHoldWarning)
        }
        try {
          const result = record(await client.request('process.stop', scope, 30000))
          if (
            !Number.isSafeInteger(result.killed) ||
            Number(result.killed) < 0 ||
            (result.delegations !== undefined &&
              (!Number.isSafeInteger(result.delegations) || Number(result.delegations) < 0))
          )
            throw Error('Hermes did not confirm the stopped processes.')
          lines.push(
            'Processes stopped · ' +
              result.killed +
              '\nDelegated tasks stopped · ' +
              (result.delegations ?? 0),
          )
        } catch (error) {
          throw Error(
            [...lines, 'Couldn’t confirm a stop for background work. ' + errorText(error)].join('\n'),
          )
        }
        reply = { kind: 'output', text: lines.join('\n') }
      } else if (name === 'tools') {
        const tools = record(await client.request('tools.show', scope))
        if (!Array.isArray(tools.sections)) throw Error('Hermes did not return a tool list.')
        const lines = tools.sections.flatMap((section) => {
          const s = record(section)
          return [
            text(s.name),
            ...(Array.isArray(s.tools) ? s.tools.map((tool) => joinTool(record(tool))) : []),
          ]
        })
        reply = {
          kind: 'output',
          text: lines.filter(Boolean).join('\n').slice(0, 150000) || 'No tools are available.',
        }
      } else if (name === 'reload') {
        const result = record(
          await (arg === 'mcp'
            ? client.request('reload.mcp', { ...scope, confirm: true }, 60000)
            : client.request('skills.reload', scope, 60000)),
        )
        if (result.ok === false || result.error || failures.test(string(result.status)))
          throw Error(text(result.error || result.message) || 'Reload failed.')
        reply = {
          kind: 'output',
          text:
            text(result.message || result.status) ||
            (arg === 'mcp' ? 'MCP servers reloaded.' : 'Skills reloaded.'),
        }
      } else if (name === 'reasoning') {
        if (!arg) {
          const result = record(await client.request('config.get', { ...scope, key: 'reasoning' }))
          reply = {
            kind: 'output',
            text:
              'Reasoning · ' +
              (text(result.value) || 'Default') +
              '\nDisplay · ' +
              (text(result.display) || 'Default'),
          }
        } else {
          const setting = reasoningCommand(arg)
          if (!setting) throw Error('Choose a supported reasoning effort or display setting.')
          const result = record(
            await client.request('config.set', {
              ...scope,
              key: 'reasoning',
              value: setting.value,
              scope: setting.scope,
            }),
          )
          if (
            result.key !== 'reasoning' ||
            !text(result.value) ||
            (result.scope && result.scope !== setting.scope) ||
            failures.test(string(result.status))
          )
            throw Error('Hermes did not confirm this reasoning setting.')
          reply = {
            kind: 'output',
            text: (setting.scope === 'global' ? 'Bot' : 'Chat') + ' reasoning · ' + text(result.value),
          }
        }
      } else {
        const body = await carried(arg)
        const result: SlashExecResult =
          match.kind === 'report'
            ? await attached(() => client.request<SlashExecResult>(
                'slash.exec',
                { ...scope, command: '/' + name + (body.text ? ' ' + body.text : ''),
                  ...('attachments' in body && body.attachments ? { attachments: body.attachments } : {}) },
                // A reviewer answers only when it has finished.
                reviewAgents.has(name) ? 600000 : 60000,
              ))
            : await client.request<CommandDispatchResult>('command.dispatch', { ...scope, name, arg }, 45000)
        this.check(profile, sid, client)
        reply = this.directive(q, client, arg, catalog, result)
        // Only this field says the reviewer took the files. Keep them otherwise.
        if (route === 'agent' && reply.kind === 'output') reply.filesUsed = result.attachments_used === true
      }
      this.check(profile, sid, client)
      history.finish(
        id,
        reply.kind === 'output'
          ? reply.text
          : reply.kind === 'alias'
            ? 'Review ' + reply.command
            : reply.notice || (reply.kind === 'prefill' ? 'Draft prepared.' : 'Message ready for review.'),
      )
      return reply
    } catch (e) {
      const message = errorText(e)
      history.finish(id, message, timeout.test(message) ? 'lost' : 'failed')
      throw e
    }
  }
}
function joinTool(tool: Record<string, unknown>) {
  return [text(tool.name), text(tool.description)].filter(Boolean).join(' — ')
}
