import { record, string } from '../src/shared/identity'
import { machineComplete, machineNeedsConfirm, machineProblem, sameMachine, sameTarget, type AgentMachine, type MachineDraft, type MachinesRequest, type MachinesView } from '../src/shared/agentMachines'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

const path = '/api/gateway-connections'
const stale = 'This machine changed on the gateway. Review it and try again.'
type Row = Record<string, unknown>

function machine(row: Row): AgentMachine | undefined {
  const id = string(row.id), host = string(row.host)
  if (row.kind !== 'ssh' || !id || !host) return
  return {
    id, host, label: string(row.label) || id, user: string(row.user), keyPath: string(row.keyPath),
    ...(typeof row.port === 'number' && Number.isInteger(row.port) ? { port: row.port } : {}),
    allowed: row.agentExec === true,
  }
}
const seen = (value: unknown) => { const row = record(value); return machine({ ...row, kind: 'ssh', agentExec: row.allowed }) }
const rows = (registry: unknown) => {
  const { connections } = record(registry)
  return Array.isArray(connections) ? connections.map(record).filter(machine) : undefined
}
const view = (list: Row[]): MachinesView => ({ machines: list.map((row) => machine(row)!) })

/** The SSH machines a gateway keeps, and which of them its Bots may use. Hermes serves the list only
 * where it serves its web app, so a 404 means there is nothing to show. */
export function agentMachines(http: GatewayHttp, owner: () => string | undefined) {
  let busy = false
  return async (q: MachinesRequest): Promise<MachinesView> => {
    const target = owner()
    if (!target) throw Error('Reconnect to this gateway first.')
    const send = async (method: 'GET' | 'POST' | 'DELETE', suffix = '', body?: unknown, timeout?: number) => {
      const current = () => owner() === target
      if (!current()) throw Error(stale)
      const answer = await http({ profile: 'default', method, path: path + suffix, body, explain: true, current, ...(timeout ? { timeout } : {}) })
      if (!current()) throw Error(stale)
      return answer
    }
    const read = async () => {
      const list = rows(await send('GET'))
      if (!list) throw Error('The gateway returned an unreadable list of machines.')
      return list
    }
    if (q.action === 'list') {
      try { return view(await read()) } catch (error) {
        if (error instanceof GatewayHttpError && [404, 405].includes(error.status)) return
        throw error
      }
    }
    if (busy) throw Error('Wait for the previous change.')
    busy = true
    try {
      const before = await read()
      const id = q.action === 'save' ? q.machine.id : q.id
      const saved = id ? before.find((row) => row.id === id) : undefined
      if (id ? !saved : q.action !== 'save') throw Error(stale)
      const old = saved && machine(saved)
      // Everything but turning access off is meant for the machine the person was shown.
      if (old && !(q.action === 'allow' && q.allowed !== true)) {
        const shown = seen('shown' in q ? q.shown : undefined)
        if (!shown || !(q.action === 'save' ? sameMachine : sameTarget)(shown, old)) throw Error(stale)
      }
      const suffix = '/' + encodeURIComponent(id ?? '')
      if (q.action === 'test') {
        const answer = await send('POST', suffix + '/test', {}, 90_000)
        const version = string(answer.version)
        return { test: { ok: answer.ok === true, ...(/^v?\d[\w.+-]{0,63}$/.test(version) ? { version } : {}) } }
      }
      if (q.action === 'remove') {
        const after = rows((await send('DELETE', suffix)).registry) ?? await read()
        if (after.some((row) => row.id === id)) throw Error('Hermes did not confirm this change. Reload and check it.')
        return view(after)
      }
      if (q.action !== 'allow' && q.action !== 'save') throw Error(stale)
      const next: MachineDraft = q.action === 'allow' ? { ...old!, allowed: q.allowed === true } : {
        id, label: string(q.machine.label).trim(), host: string(q.machine.host).trim(), user: string(q.machine.user).trim(),
        keyPath: string(q.machine.keyPath).trim(), port: q.machine.port, allowed: q.machine.allowed === true,
      }
      // An existing machine with a reserved id can still have its access turned off.
      if (q.action === 'save' || next.allowed) {
        const problem = machineProblem(next)
        if (problem || !machineComplete(next)) throw Error(problem?.replace('%@', () => next.label) ?? 'Add a name and an address.')
      }
      if (machineNeedsConfirm(next, old) && !('confirmed' in q && q.confirmed === true)) throw Error('Confirm that Bots may use this machine.')
      // Everything Hermes sent goes back, so fields HQ doesn't show survive. A cleared one is sent empty,
      // because the gateway keeps what a save leaves out. The token summary is Hermes's own.
      const { tokenSet: _set, tokenPreview: _preview, headerNames: _names, ...kept } = saved ?? {}
      const answer = await send('POST', '', {
        ...kept, kind: 'ssh', label: next.label, host: next.host, user: next.user, port: next.port ?? null,
        keyPath: next.keyPath, agentExec: next.allowed,
      })
      const after = rows(answer.registry) ?? await read()
      const made = id ?? string(record(answer.connection).id)
      const result = after.find((row) => made ? row.id === made : row.label === next.label)
      if (!result || machine(result)!.allowed !== next.allowed) throw Error('Hermes did not confirm this change. Reload and check it.')
      return view(after)
    } finally {
      busy = false
    }
  }
}
