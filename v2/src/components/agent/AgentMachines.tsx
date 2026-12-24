import { useEffect, useRef, useState } from 'react'
import { Pencil, Plus, Server } from 'lucide-react'
import { uiText } from '../../shared/localization'
import { machineComplete, machineNeedsConfirm, machineProblem, machineTarget, sameMachine, type AgentMachine, type MachineDraft, type MachinesRequest } from '../../shared/agentMachines'
import { useHQ } from '../../store'
import { Button, Dialog, Feedback, Row, Section, Spinner, Toggle, useResource } from '../ui'
import type { FeatureProps } from './AgentHub'
import { useAction } from './Workspace'

const call = (q: MachinesRequest) => window.hq.call('agentMachines', q)
const fill = (text: string, value: string) => uiText(text).replace('%@', () => value)
const blank: MachineDraft = { label: '', host: '', user: '', keyPath: '', allowed: false }

/** System status offers the page only after the gateway has answered with its list. */
export function MachinesRow({ open }: { open: () => void }) {
  const gateway = useHQ((s) => s.host?.gatewayId)
  const saved = useResource(() => call({ action: 'list' }), [gateway])
  const machines = saved.value?.machines
  if (!machines) return null
  const allowed = machines.filter((machine) => machine.allowed).map((machine) => machine.label)
  return <Row icon={Server} action={open} detail={allowed.join(', ') || uiText('Other computers this gateway reaches over SSH')}>
    {uiText('Machines Bots can use')}
  </Row>
}

// shown: the saved machine this is about. A new one has none.
type Asking = { kind: 'allow' | 'remove'; machine: MachineDraft; shown?: AgentMachine; from: 'list' | 'form' }
export function AgentMachines({ protect }: Pick<FeatureProps, 'protect'>) {
  const locked = !!useHQ((s) => s.host?.readOnly)
  const gateway = useHQ((s) => s.host?.gatewayId)
  const saved = useResource(() => call({ action: 'list' }), [gateway], true)
  const [draft, edit] = useState<MachineDraft>()
  const [port, setPort] = useState('')
  const [before, original] = useState<AgentMachine>()
  const [asking, ask] = useState<Asking>()
  const [tested, setTested] = useState<{ ok: boolean; text: string }>()
  const action = useAction()
  const back = useRef<HTMLDivElement>(null)
  const next: MachineDraft | undefined = draft && {
    // 0 is refused in words.
    ...draft, port: port.trim() ? (/^\d{1,6}$/.test(port.trim()) ? Number(port) : 0) : undefined,
  }
  const dirty = !!next && !sameMachine(next, before ?? blank)
  const problem = next && machineProblem(next)
  useEffect(() => {
    if (dirty) protect('server edit')
    return () => protect()
  }, [dirty, protect])
  const machines = saved.value?.machines
  if (!machines) return saved.loading || saved.error ? <Feedback {...saved} /> :
    <p className="agent-copy">{uiText('This gateway does not keep a list of machines. Hermes offers it only where it serves its web app.')}</p>

  function start(machine?: AgentMachine | 'new') {
    action.reset()
    setTested(undefined)
    original(machine === 'new' ? undefined : machine)
    setPort(machine && machine !== 'new' && machine.port ? String(machine.port) : '')
    edit(machine === 'new' ? blank : machine)
    if (!machine) requestAnimationFrame(() => back.current?.querySelector<HTMLElement>('button')?.focus())
  }
  const attempt = (work: () => Promise<void>) => void action.run(async () => {
    try { await work() } catch (error) {
      const fresh = await call({ action: 'list' }).catch(() => undefined)
      if (fresh?.machines) saved.reloadWith(fresh)
      // The form still shows the old machine, so another try from it could never work.
      const now = fresh?.machines?.find(({ id }) => id === before?.id)
      if (before && fresh?.machines && !(now && sameMachine(now, before))) start()
      throw error
    }
  })
  const send = (q: MachinesRequest, close = false) => attempt(async () => {
    const value = await call(q)
    if (value) saved.reloadWith(value)
    if (close) start()
  })
  const save = (machine: MachineDraft, confirmed = false) => send({ action: 'save', machine, shown: before, confirmed }, true)
  const test = () => before && attempt(async () => {
    setTested(undefined)
    const result = (await call({ action: 'test', id: before.id, shown: before }))?.test
    setTested(result?.ok
      ? { ok: true, text: result.version ? fill('Connected. It runs Hermes %@.', result.version) : uiText('Connected.') }
      : { ok: false, text: uiText('The gateway couldn’t reach it.') })
  })
  const patch = (change: Partial<MachineDraft>) => edit({ ...draft!, ...change })
  const field = (label: string, key: 'label' | 'host' | 'user' | 'keyPath', placeholder: string, limit: number) => <label>
    {uiText(label)}
    <input className="field" value={draft![key]} maxLength={limit} placeholder={placeholder} spellCheck={false} autoComplete="off" autoFocus={key === 'label'} disabled={locked}
      onChange={(e) => patch({ [key]: e.target.value })} />
  </label>
  return <div ref={back}>
    {!next ? <Section className="inset-copy" title={uiText('Machines')}>
      <p className="agent-copy">{uiText('Other computers this gateway reaches over SSH. Bots use one only when you allow it, and only in new chats.')}</p>
      {machines.map((machine) => <Row key={machine.id} icon={Server} detail={machineTarget(machine)} right={<>
        {!locked && <Button plain icon={Pencil} label={fill('Edit %@', machine.label)} disabled={action.busy} onClick={() => start(machine)} />}
        <Toggle label={fill('Let Bots use %@', machine.label)} on={machine.allowed} disabled={locked || action.busy}
          change={(allowed) => allowed ? ask({ kind: 'allow', machine: { ...machine, allowed }, shown: machine, from: 'list' })
            : send({ action: 'allow', id: machine.id, allowed: false })} />
      </>}>{machine.label}</Row>)}
      {!machines.length && <p className="agent-copy">{uiText('No machines yet.')}</p>}
      {!locked && <Row icon={Plus} action={() => start('new')}>{uiText('Add Machine…')}</Row>}
      {locked && <p className="agent-copy">{uiText('This gateway is read-only here, so machines can’t be changed.')}</p>}
    </Section> : <Section className="inset-copy" title={before ? before.label : uiText('Add Machine')}>
      <form onSubmit={(e) => {
        e.preventDefault()
        if (locked || action.busy || !dirty || !machineComplete(next)) return
        if (machineNeedsConfirm(next, before)) ask({ kind: 'allow', machine: next, shown: before, from: 'form' })
        else save(next)
      }}>
        <fieldset className="agent-form" disabled={action.busy}>
          {field('Name', 'label', 'Studio', 64)}
          {field('Address', 'host', 'studio.example.com', 255)}
          {field('User', 'user', uiText('Optional'), 64)}
          <label>{uiText('Port')}
            <input className="field" inputMode="numeric" value={port} maxLength={6} placeholder="22" autoComplete="off" disabled={locked} onChange={(e) => setPort(e.target.value)} />
          </label>
          {field('Key File', 'keyPath', uiText('Optional'), 1024)}
          {problem ? <p className="danger" role="alert">{fill(problem, next.label.trim())}</p> :
            <p>{uiText('The key file is a path on the gateway’s computer, not on this Mac. Leave it empty to use that computer’s own SSH setup.')}</p>}
          <Row detail={uiText('Bots can run commands there as that user. A chat’s machines are set when it starts, so a change applies to new chats only.')}
            right={<Toggle label={uiText('Bots Can Use This Machine')} on={next.allowed} disabled={locked || action.busy} change={(allowed) => patch({ allowed })} />}>
            {uiText('Bots Can Use This Machine')}
          </Row>
          {before && <Row detail={dirty ? uiText('Save your changes first.') : tested
              ? <span role="status" className={tested.ok ? undefined : 'danger'}>{tested.text}</span>
              : uiText('Connects from the gateway and looks for Hermes there.')}
            right={<button type="button" className="secondary" disabled={dirty || locked} onClick={test}>{uiText('Test Connection')}</button>}>
            {uiText('Connection')}
          </Row>}
          <div className="agent-actions">
            {before && <button type="button" className="secondary danger" disabled={locked} onClick={() => ask({ kind: 'remove', machine: before, shown: before, from: 'form' })}>{uiText('Remove Machine')}</button>}
            <span className="spacer" />
            <button type="button" className="secondary" onClick={() => start()}>{uiText('Cancel')}</button>
            <button type="submit" className="primary" disabled={locked || !dirty || !machineComplete(next)}>
              {action.busy && <Spinner />}{uiText(before ? 'Save' : 'Add')}
            </button>
          </div>
        </fieldset>
      </form>
    </Section>}
    {action.feedback}
    {saved.error && !action.feedback && <Feedback {...saved} />}
    {asking && <Dialog header label={fill(asking.kind === 'allow' ? 'Let Bots use %@?' : 'Remove %@?', asking.machine.label.trim())} onClose={() => ask(undefined)}
      footer={<>
        <button type="button" className="secondary" data-focus onClick={() => ask(undefined)}>{uiText('Cancel')}</button>
        <button type="button" className="primary" onClick={() => {
          const { kind, from, machine, shown } = asking
          ask(undefined)
          if (from === 'form' && kind === 'allow') save(machine, true)
          else if (shown) send(kind === 'remove' ? { action: 'remove', id: shown.id, shown }
            : { action: 'allow', id: shown.id, allowed: true, shown, confirmed: true }, kind === 'remove')
        }}>{uiText(asking.kind === 'allow' ? 'Allow' : 'Remove Machine')}</button>
      </>}>
      <div className="dialog-body">
        <p>{asking.kind === 'allow'
          ? fill('Bots on this gateway will be able to run commands on %@ as that user. This applies to new chats only.', machineTarget(asking.machine))
          : uiText('Bots can’t use it any more. Nothing on that computer changes.')}</p>
      </div>
    </Dialog>}
  </div>
}
