import type { LiveAction, ShellTab } from '../../src/shared/clawLive'
import { parts, safe, text, type Data } from './fields'
import type { Page } from './page'
import { list, openShell, shellStream, title, verify } from './terminal'

type Open = { info: Data; run: number; stream: ReturnType<typeof shellStream> }
const detail = (d: Data) => safe(parts(d.shell, d.cwd, d.owner))
const agentOwned = (d: Data) => text(d.owner).startsWith('agent:')

// A terminal page: the shells open here, and the gateway’s other live ones to pick from.
export function terminalSession(p: Page, first: Data) {
  const open = new Map<string, Open>()
  let listed: Data[] = []
  let runs = 0
  let busy = false
  const canList = p.can('terminal.list', 'admin')
  function add(info: Data) {
    const id = text(info.sessionId)
    open.get(id)?.stream.drop()
    open.set(id, { info, run: runs++, stream: shellStream(p, info) })
    return id
  }
  const mine = (id: string) => {
    const held = open.get(id)
    return held && !held.stream.lost() ? held : undefined
  }
  const tab = (id: string, d: Data, live: boolean): ShellTab => ({
    id,
    title: safe(title(d)),
    detail: detail(d),
    agent: agentOwned(d),
    attached: d.attached === true,
    open: !!mine(id),
    live,
    run: open.get(id)?.run ?? -1,
  })
  function show(front?: string, error?: string) {
    const running = new Set(listed.map((d) => text(d.sessionId)))
    p.send({
      kind: 'shells',
      tabs: [
        ...listed.map((d) => tab(text(d.sessionId), d, true)),
        ...[...open]
          .filter(([id]) => !running.has(id))
          .map(([id, held]) => tab(id, held.info, !held.stream.ended())),
      ],
      front,
      error,
    })
  }
  let asked = 0
  async function refresh(front?: string) {
    if (!canList) return show(front)
    const turn = ++asked
    try {
      const latest = await list(p)
      if (turn === asked) listed = latest
      show(front)
    } catch {
      if (!p.signal.aborted) show(front, 'Couldn’t list the other terminals. Refresh to try again.')
    }
  }
  const shown = (id: unknown) => {
    const found = listed.find((d) => text(d.sessionId) === id)
    if (!found) throw Error('This terminal is no longer listed. Refresh the terminals.')
    return found
  }
  // Someone can take a shell over while the approval is open, so check on both sides of it.
  async function approved(d: Data) {
    await verify(p, d)
    await p.host.approve()
    await verify(p, d)
  }
  async function change(event: LiveAction) {
    switch (event.action) {
      case 'newShell': {
        p.assert('terminal.open', 'admin')
        await p.host.approve()
        const id = add(await openShell(p))
        return refresh(id)
      }
      case 'takeShell': {
        if (mine(event.value)) return show(event.value)
        const target = shown(event.value)
        await approved(target)
        return refresh(add(target))
      }
      case 'endShell': {
        p.assert('terminal.close', 'admin')
        // The list can predate this page’s own connection to it.
        if (mine(event.value)) {
          listed = await list(p)
          if (!listed.some((d) => d.sessionId === event.value)) {
            remove(event.value)
            return refresh()
          }
        }
        const target = shown(event.value)
        try {
          await approved(target)
          await p.call('terminal.close', { sessionId: target.sessionId }, 'admin')
        } catch (e) {
          // One that had already ended has nothing left to close. Its tab still goes.
          if (!open.get(event.value)?.stream.ended()) throw e
        }
        remove(event.value)
        return refresh()
      }
    }
  }
  function remove(id: string) {
    open.get(id)?.stream.drop()
    open.delete(id)
  }
  const off = p.wire.listen?.((name, d) => {
    const id = text(d.sessionId) || text(d.id)
    if (name === 'terminal.exit' && (open.has(id) || listed.some((it) => it.sessionId === id))) void refresh()
  })
  if (off) p.signal.addEventListener('abort', off, { once: true })
  const initial = add(first)
  const opening = open.get(initial)!
  p.bind({
    view: {
      kind: 'terminal',
      shell: initial,
      name: safe(title(first)),
      detail: detail(first),
      upload: opening.stream.upload,
    },
    async handle(event, shell = initial) {
      switch (event.action) {
        case 'tabs':
          return refresh()
        case 'hideShell': {
          const held = open.get(event.value)
          if (held && !held.stream.ended()) throw Error('This terminal is still running.')
          remove(event.value)
          return refresh()
        }
        case 'newShell':
        case 'takeShell':
        case 'endShell':
          if (busy) throw Error('Finish the open terminal change first.')
          busy = true
          try {
            return await change(event)
          } finally {
            busy = false
          }
      }
      const held = open.get(shell)
      // A screen that is closing still settles its last output.
      if (!held && (event.action === 'ack' || event.action === 'resize')) return
      if (!held) throw Error('This terminal is not open here. Choose it from the tabs.')
      return held.stream.handle(event)
    },
  })
}
