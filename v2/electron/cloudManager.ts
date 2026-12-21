import { CloudSleep } from './cloudSleep'
import { randomUUID } from 'node:crypto'
import { record } from '../src/shared/identity'
import type { CloudCommand, CloudView, CloudAction, CloudAgent, CloudReview } from '../src/shared/cloud'
import { cloudAsleep, cloudPending } from '../src/shared/cloud'
import { type CloudPortal } from './cloudPortal'
import {
  agentsFrom,
  cloudForms,
  cloudSchema,
  estimate,
  label,
  money,
  teamStatus,
  type CloudSchema,
} from './cloudTools'
import { reviewCloud } from './cloudReview'

const unavailable = 'This Nous Portal account does not offer that control.'
const changed = 'The Cloud account or agent changed. Refresh and review it again.'
type Review = {
  review: CloudReview
  account: string
  agent?: string
  args: Record<string, unknown>
  expires: number
  snapshot: string
  timer: NodeJS.Timeout
}
type Navigation = {
  open: (url: string) => Promise<void>
  desktop: (agent: CloudAgent, account: string) => Promise<void>
  connect: (agent: CloudAgent, account: string) => Promise<void>
  clear: (account: string, agent?: string) => void | Promise<void>
}
const empty = (): CloudView => ({ agents: [], forms: [] })
type Tool = 'agents' | 'agent' | 'team_gateway'
export class CloudManager {
  private busy?: { signal: AbortSignal; read: boolean }
  private tools = new Map<Tool, CloudSchema>()
  private reviews = new Map<string, Review>()
  private creates = new Map<string, number>()
  constructor(readonly portal: CloudPortal, readonly sleep = new CloudSleep()) {}
  discard(owner: string) {
    const row = this.reviews.get(owner)
    if (row) clearTimeout(row.timer)
    this.reviews.delete(owner)
  }
  private invalidate() {
    for (const key of this.reviews.keys()) this.discard(key)
    this.tools.clear()
  }
  private async schemas(account: string, signal: AbortSignal) {
    const reply = record(await this.portal.rpc(account, 'tools/list', {}, signal))
    signal.throwIfAborted()
    const tools = new Map<Tool, CloudSchema>()
    if (Array.isArray(reply.tools))
      for (const tool of reply.tools) {
        const { name, inputSchema } = record(tool)
        if (name === 'agent' || name === 'agents' || name === 'team_gateway')
          tools.set(name, cloudSchema(inputSchema))
      }
    if (!tools.get('agents')?.has('list')) throw Error('Cloud agent listing is unavailable on this account.')
    this.tools = tools
  }
  private async call(
    account: string,
    signal: AbortSignal,
    tool: Tool,
    action: string,
    agent?: CloudAgent,
    fields: Record<string, unknown> = {},
  ) {
    const branch = this.tools.get(tool)?.get(action)
    if (!branch) throw Error(unavailable)
    const args = { ...fields, [branch.key]: action }
    if (agent) args[branch.idKey] = branch.idKey === 'name' ? agent.name : agent.id
    const result = record(
      await this.portal.rpc(account, 'tools/call', { name: tool, arguments: args }, signal),
    )
    signal.throwIfAborted()
    if (result.isError === true)
      throw Error('Nous Portal declined this request. Check the selected agent and your permissions.')
    if (result.structuredContent != null) return result.structuredContent
    const text = Array.isArray(result.content)
      ? result.content
          .map((v) => record(v).text)
          .filter((v) => typeof v === 'string')
          .join('\n')
      : ''
    try {
      return JSON.parse(text) as unknown
    } catch {
      return text
    }
  }
  private async list(account: string, signal: AbortSignal, selected?: string): Promise<CloudView> {
    await this.schemas(account, signal)
    const list = await this.call(account, signal, 'agents', 'list')
    if (typeof list !== 'object' || !list) throw Error('Nous Portal did not provide an agent list.')
    const meta = record(list),
      org = record(meta.organization)
    const agents = agentsFrom(list)
    if (new Set(agents.map(agent => agent.id)).size !== agents.length)
      throw Error('Nous Portal returned duplicate agent IDs. Refresh before choosing an agent.')
    this.sleep.update(agents)
    const summary: CloudView = {
      account,
      agents,
      forms: cloudForms(this.tools.get('agent') ?? new Map()),
      balance: money(
        meta.balanceUsd ?? meta.balance_usd ?? meta.balance ?? org.balanceUsd ?? org.balance_usd,
      ),
      organization: label(org.name, meta.organizationName, meta.org_name, meta.accountName),
    }
    if (!selected) return summary
    const target = agents.find((agent) => agent.id === selected)
    if (!target) return summary
    summary.selected = target.id
    // A name-addressed action is ambiguous if two agents have the same display name.
    const duplicate = agents.some(other => other.id !== target.id && other.name.toLowerCase() === target.name.toLowerCase())
    const supports = (tool: Tool, action: string) => {
      const branch = this.tools.get(tool)?.get(action)
      return branch && (!duplicate || branch.idKey !== 'name')
    }
    if (duplicate) summary.forms = summary.forms.filter(form => form.action === 'create' || supports('agent', form.action))
    const info = this.tools.get('agents')
    const read = async (tool: Tool, action: string) => {
      if (!supports(tool, action)) return
      try {
        return await this.call(account, signal, tool, action, target)
      } catch {
        signal.throwIfAborted()
        this.portal.assert(account)
      }
    }
    const detail = agentsFrom(await read('agents', info?.has('status') ? 'status' : 'get')).find(
      (a) => a.id === selected,
    )
    if (detail) {
      for (const [key, value] of Object.entries(detail))
        if (
          value !== undefined &&
          !(Array.isArray(value) && !value.length) &&
          !(key === 'status' && value === 'unknown') &&
          !(key === 'name' && value === selected)
        )
          Object.assign(target, { [key]: value })
    }
    this.sleep.update([target])
    target.cost = estimate(await read('agents', 'cost_estimate'))
    Object.assign(target, teamStatus(await read('team_gateway', 'status')) ?? {})
    return summary
  }
  async command(owner: string, q: CloudCommand, abort: AbortSignal, nav: Navigation): Promise<CloudView> {
    // Back and Refresh cancel silent polling. A transport may still be
    // draining that read when the next click arrives. Never preempt a write.
    if (this.busy && !(this.busy.read && this.busy.signal.aborted))
      throw Error('Finish or cancel the current Cloud request first.')
    abort.throwIfAborted()
    if (q.kind === 'discard') {
      this.discard(owner)
      return empty()
    }
    const signal = AbortSignal.any([
      abort,
      AbortSignal.timeout(q.kind === 'login' ? 610000 : q.kind === 'confirm' ? 330000 : 65000),
    ])
    const operation = { signal, read: q.kind === 'list' || q.kind === 'detail' }
    this.busy = operation
    try {
      const previous = this.portal.account
      if (q.kind === 'login') {
        const account = await this.portal.signIn(nav.open, signal)
        if (previous) await nav.clear(previous)
        this.invalidate()
        return await this.list(account, signal)
      }
      if (q.kind === 'list') return previous ? await this.list(previous, signal) : empty()
      if (!('account' in q)) throw Error(changed)
      const account = q.account
      this.portal.assert(account)
      if (q.kind === 'logout') {
        this.portal.signOut(account)
        this.invalidate()
        await nav.clear(account)
        return empty()
      }
      if (q.kind === 'detail') return await this.list(account, signal, q.agent)
      if (q.kind === 'desktop' || q.kind === 'connect') {
        const view = await this.list(account, signal, q.agent)
        const agent = view.agents.find((a) => a.id === q.agent)
        if (!agent?.address || cloudAsleep(agent.status) || cloudPending(agent.status))
          throw Error('Start the agent and wait for its dashboard to be ready.')
        signal.throwIfAborted()
        if (q.kind === 'desktop') await nav.desktop(agent, account)
        else await nav.connect(agent, account)
        return view
      }
      if (q.kind === 'review') {
        this.discard(owner)
        const { agent, action } = q.draft
        const view = await this.list(account, signal, agent)
        const target = view.agents.find((a) => a.id === agent)
        const checked = reviewCloud(q.draft, view.forms, view.agents)
        const key = account + '|' + checked.review.name.toLowerCase()
        if (action === 'create' && (this.creates.get(key) ?? 0) > Date.now())
          throw Error(
            'A creation request for this name may still be running. Refresh the list before creating another agent.',
          )
        const review = { ...checked.review, id: randomUUID(), cost: target?.cost }
        const timer = setTimeout(() => this.discard(owner), 120000)
        timer.unref()
        this.reviews.set(owner, {
          review,
          account,
          agent,
          args: checked.args,
          expires: Date.now() + 120000,
          timer,
          snapshot: this.snapshot(view, agent, action),
        })
        return { ...view, review }
      }
      if (q.kind !== 'confirm') throw Error(unavailable)
      const item = this.reviews.get(owner)
      if (!item || item.account !== account || item.review.id !== q.review || item.expires <= Date.now())
        throw Error(changed)
      this.discard(owner)
      const { agent, review, args } = item,
        { action, name } = review
      if ((review.paid && q.paid !== true) || (action === 'destroy' && q.name !== name))
        throw Error('Review the impact and confirm this agent first.')
      const current = await this.list(account, signal, agent)
      if (this.snapshot(current, agent, action) !== item.snapshot || item.expires <= Date.now())
        throw Error(changed)
      const target = current.agents.find((a) => a.id === agent)
      if (action !== 'create' && !target) throw Error(changed)
      const key = account + '|' + name.toLowerCase()
      if (action === 'create') {
        if (
          (this.creates.get(key) ?? 0) > Date.now() ||
          current.agents.some((a) => a.name.toLowerCase() === name.toLowerCase())
        )
          throw Error(changed)
        this.creates.set(key, Date.now() + 10 * 60 * 1000)
      }
      signal.throwIfAborted()
      let reply: unknown
      try {
        reply = await this.call(account, signal, 'agent', action, target, args)
      } catch {
        throw Error(
          'Could not confirm the change. It may still be running on Nous Portal. Refresh before trying again.',
        )
      }
      if (agent && (action === 'stop' || action === 'destroy')) {
        this.sleep.update([{address:target?.address, status:'stopped'}])
        await nav.clear(account, agent)
      }
      const created = action === 'create' ? agentsFrom(reply).find((a) => a.name === name)?.id : undefined
      try {
        const view = await this.list(account, signal, created ?? agent)
        if (action === 'create') view.selected ??= view.agents.find((a) => a.name === name)?.id
        return { ...view, message: 'Request accepted. Changes may take a few minutes.' }
      } catch {
        throw Error('Request accepted. Refresh to check its progress.')
      }
    } finally {
      if (this.busy === operation) this.busy = undefined
    }
  }
  private snapshot(view: CloudView, agent: string | undefined, action: CloudAction) {
    const target = view.agents.find((a) => a.id === agent)
    const branch = this.tools.get('agent')?.get(action)
    return JSON.stringify([
      view.account,
      branch?.idKey, branch?.key,
      view.organization,
      view.balance,
      view.forms.find((f) => f.action === action),
      // Accrued usage may tick while the review is open. A rate change needs fresh consent.
      target && { ...target, cost: target.cost?.split(' · ').filter(line => !line.endsWith(' to date')).join(' · ') || undefined },
    ])
  }
}
