import assert from 'node:assert/strict'
import { clawService } from '../../electron/claw'
import type { ClawPanel, ClawTool } from '../../src/shared/clawTools'
import type { Data } from '../../electron/claw/fields'
import type { Grant, HostOps } from '../../electron/claw/page'
export type MockRPC = Record<string, (params: Data) => Data | Promise<Data>>
export function workbench(methods: MockRPC, host: Partial<HostOps> = {}) {
  const profile = 'main'
  const listeners = new Set<(name: string, payload: Data) => void>()
  const event = (name: string, payload: Data) => {
    for (const receive of listeners) receive(name, payload)
  }
  const calls: { method: string; params: Data }[] = []
  const state = {
    admin: true,
    writable: true,
    approve: true,
    approvals: 0,
    epoch: 'first',
    opens: [] as string[],
  }
  const service = clawService(
    (name) => {
      if (!['main', 'maple'].includes(name)) throw Error('No such agent.')
      const epoch = state.epoch
      return {
        epoch,
        listen: (receive) => {
          listeners.add(receive)
          return () => {
            listeners.delete(receive)
          }
        },
        valid: () => state.epoch === epoch,
        supports: (method) => Object.hasOwn(methods, method),
        allows: (grant: Grant) => state.admin || ['read', 'write', 'approvals', 'questions'].includes(grant),
        request: async (method, params) => {
          calls.push({ method, params: structuredClone(params) })
          assert.ok(Object.hasOwn(methods, method), 'unexpected method ' + method)
          return structuredClone(await methods[method](params))
        },
      }
    },
    {
      approve: async () => {
        state.approvals++
        if (!state.approve) throw Error('Device approval cancelled.')
      },
      open: async (url) => {
        state.opens.push(url)
      },
      ...host,
    },
    () => state.writable,
  )
  const open = async (section: ClawTool) => (await service.run({ profile, action: 'page', section })).panel!
  const actions = (screen: ClawPanel) =>
    screen.groups.flatMap((g) => g.rows.flatMap((r) => [...(r.actions || []), ...(r.move ? [r.move] : [])]))
  const control = (panel: ClawPanel, title: string, index = 0) => {
    const command = actions(panel).filter((c) => c.label === title)[index]
    assert.ok(
      command,
      'Missing ' +
        title +
        ' in ' +
        actions(panel)
          .map((a) => a.label)
          .join(', '),
    )
    return command.id
  }
  const visit = async (panel: ClawPanel, title: string, values: Record<string, string> = {}, i = 0) =>
    (await service.run({ profile, action: 'visit', page: panel.id, id: control(panel, title, i), values }))
      .panel!
  const review = async (panel: ClawPanel, title: string, values: Record<string, string> = {}, i = 0) =>
    (await service.run({ profile, action: 'review', page: panel.id, id: control(panel, title, i), values }))
      .review!
  const confirm = async (panel: ClawPanel, token: string) =>
    service.run({ profile, action: 'confirm', page: panel.id, token })
  const apply = async (panel: ClawPanel, title: string, values: Record<string, string> = {}, i = 0) => {
    const ticket = await review(panel, title, values, i)
    return (await confirm(panel, ticket.token)).panel!
  }
  const sent = (method: string) => calls.filter((r) => r.method === method).map((r) => r.params)
  return {
    state,
    listeners,
    event,
    stream: (panel: ClawPanel, input: import('../../src/shared/clawLive').LiveAction, shell?: string) =>
      service.stream({ profile, page: panel.id, input, shell }),
    methods,
    service,
    profile,
    calls,
    open,
    actions,
    control,
    visit,
    review,
    confirm,
    apply,
    sent,
  }
}
