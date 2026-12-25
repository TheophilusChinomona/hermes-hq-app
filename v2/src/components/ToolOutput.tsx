import { uiText } from '../shared/localization'
import { StepCapture } from './DisplayHistory'
import { ScreenSteps } from './ScreenSteps'
import { createContext, useContext, useRef, useState } from 'react'
import { ChevronDown, Copy } from 'lucide-react'
import { stepExit, stepOutput } from '../shared/stepOutput'
import { errorText } from '../shared/identity'
import { short } from '../shared/messages'
import type { Message } from '../shared/types'
import { localPage, outputLimit, outputPageSize, type OutputPage } from '../shared/toolOutput'
import { get, toast } from '../store'
import { Button, Spinner, copy, useResource } from './ui'

const partial = 'Only a preview was recorded. The full output is unavailable.'
// A chat on another gateway reads its own results. Every other chat asks this one.
type Reader = (input: { token: string; offset?: number; full?: boolean }) => Promise<OutputPage>
export const OutputReader = createContext<Reader>((input) => window.hq.call('toolOutput', input))
async function fullOutput(call: Message, read: Reader) {
  if (call.outputToken) return (await read({ token: call.outputToken, full: true })).text
  if (call.partialOutput || call.result?.endsWith('… (truncated)')) throw Error(partial)
  return call.result || ''
}
async function copyIfCurrent(read: () => Promise<string>) {
  const key = get().key
  const reply = get().reply?.key
  try {
    const value = await read()
    if (get().key !== key || get().reply?.key !== reply) return
    await copy(value)
  } catch (e) {
    toast(e)
  }
}
export function CopySteps({ rows, notes = [] }: { rows: Message[]; notes?: Message[] }) {
  const read = useContext(OutputReader)
  const [busy, working] = useState(false)
  async function all() {
    if (busy) return
    working(true)
    await copyIfCurrent(async () => {
      const pieces: string[] = []
      let size = 0
      for (const m of [...notes, ...rows].sort((a, b) => a.time - b.time)) {
        if (m.args?.endsWith('… (truncated)'))
          throw Error('A step’s input is incomplete. Copy the steps individually.')
        const block = [m.name || m.text, m.args, await fullOutput(m, read)].filter(Boolean).join('\n')
        size += new TextEncoder().encode(block).byteLength + 2
        if (size > outputLimit)
          throw Error('These steps are too large to copy together. Copy them individually.')
        pieces.push(block)
      }
      return pieces.join('\n\n')
    })
    working(false)
  }
  return (
    <button type="button" className="copy-steps" disabled={busy} onClick={() => void all()}>
      {busy ? <Spinner /> : <Copy size={13} />} {uiText('Copy all steps')}
    </button>
  )
}

/** A step's result: its parts when the gateway sent them apart, otherwise the whole of it. */
export function StepResult({ call }: { call: Message }) {
  const split = stepOutput(call)
  if (!split)
    return (
      <>
        <ToolValue key={call.outputToken || call.id} label="Output" value={call.result || ''} call={call} />
        {call.exit?.stderr && <ToolValue label="Error output" value={call.exit.stderr} />}
        {call.exit?.code !== undefined && (
          <p className="exit-code">
            <small>{uiText('Exit code')}</small> <code>{call.exit.code}</code>
          </p>
        )}
      </>
    )
  return (
    <>
      {split.error && <ToolValue label="Error" value={split.error} />}
      {split.output.trim() && <ToolValue label="Output" value={split.output} />}
      {split.errorOutput && <ToolValue label="Error output" value={split.errorOutput} />}
      {split.exitCode !== undefined && (
        <p className="exit-code">
          <small>{uiText('Exit code')}</small> <code>{split.exitCode}</code>
        </p>
      )}
      {split.rest && <ToolValue label="Details" value={split.rest} />}
      {!split.error && !split.output.trim() && !split.errorOutput && !split.rest && (
        <small>{uiText('No output was recorded for this step.')}</small>
      )}
    </>
  )
}
export function ToolValue({
  label,
  value,
  call,
}: {
  label: 'Input' | 'Output' | 'Error' | 'Error output' | 'Details'
  value: string
  call?: Message
}) {
  const read = useContext(OutputReader)
  const [offsets, go] = useState([0])
  const [copying, working] = useState(false)
  const offset = offsets.at(-1)!
  const pre = useRef<HTMLPreElement>(null)
  const token = call?.outputToken
  const {
    value: page,
    error,
    loading,
    reload,
  } = useResource(
    async () => (token ? read({ token, offset }) : localPage(value, offset)),
    [token, value, offset],
  )
  const partialValue = !token && (call?.partialOutput || value.endsWith('… (truncated)'))
  const pages = page?.total ? Math.ceil(page.total / outputPageSize) : undefined
  const count = page?.total?.toLocaleString()
  const text = page?.text ?? (!offset && !loading ? value : '')
  function turn(offsets: number[]) {
    go(offsets)
    pre.current?.scrollTo(0, 0)
  }
  return (
    <div className="tool-value">
      <div>
        <small>
          {uiText(label)}
          {count && (page?.next || offset) ? ' · ' + count + ' characters' : ''}
        </small>
        <Button
          plain
          icon={Copy}
          size={14}
          label={'Copy ' + label.toLowerCase()}
          disabled={copying || !!partialValue}
          onClick={async () => {
            working(true)
            await copyIfCurrent(async () => (call ? fullOutput(call, read) : value))
            working(false)
          }}
        />
      </div>
      {loading && (
        <small role="status">
          {uiText('Loading')} {label.toLowerCase()}…
        </small>
      )}
      {error && (
        <p role="alert">
          {errorText(error)}{' '}
          <button className="link" onClick={reload}>
            {uiText('Retry')}
          </button>
        </p>
      )}
      {partialValue && <small role="status">{partial}</small>}
      {text && (
        <pre tabIndex={0} ref={pre} role="region" aria-label={uiText(label)}>
          {text}
        </pre>
      )}
      {(offset > 0 || page?.next != null) && (
        <div className="output-pager" role="group" aria-label={label + ' pages'}>
          <button
            className="link"
            type="button"
            disabled={!offset || loading}
            onClick={() => turn(offsets.slice(0, -1))}
          >
            {uiText('Previous')}
          </button>
          <span aria-live="polite">
            {uiText('Page')} {offsets.length}
            {pages && pages >= offsets.length ? ' of ' + pages : ''}
          </span>
          <button
            className="link"
            type="button"
            disabled={loading || page?.next == null}
            onClick={() => page?.next != null && turn([...offsets, page.next])}
          >
            {uiText('Next')}
          </button>
        </div>
      )}
    </div>
  )
}

export function StepDisclosure({ call: m }: { call: Message }) {
  const [open, set] = useState(false)
  const exit = m.pending ? undefined : stepExit(m)
  return (
    <details data-mid={m.id} onToggle={(e) => set(e.currentTarget.open)}>
      <summary>
        {m.name || m.text}
        {m.outcomeUnknown
          ? ' · ' + uiText('Outcome unknown')
          : exit !== undefined
            ? ' · ' + uiText('Exit %d').replace('%d', String(exit))
            : m.toolFailed
              ? ' ' + uiText('· Failed')
              : m.stopped
                ? ' ' + uiText('· Stopped')
                : m.outcomeUnavailable
                  ? ' ' + uiText('· Result unavailable')
                  : ''}
        <span>{short(m.args ?? m.result ?? '', 52)}</span>
        <ChevronDown size={13} />
      </summary>
      {open && (
        <>
          {m.outcomeUnknown && (
            <small role="status">
              {uiText('It may have gone through. Check the app before trying again.')}
            </small>
          )}
          {m.outputWarning && <small role="status">{m.outputWarning}</small>}
          {m.screenCapture && <StepCapture token={m.screenCapture} />}
          <ScreenSteps call={m} />
          {m.args && <ToolValue label="Input" value={m.args} />}
          {(m.result || m.outputToken || m.partialOutput) && <StepResult call={m} />}
          {m.outcomeUnavailable && (
            <small>
              {uiText(
                'This gateway supplied the step without its result. Check the original before trying again.',
              )}
            </small>
          )}
          {!m.outcomeUnavailable &&
            !m.args &&
            !m.result &&
            !m.outputToken &&
            !m.partialOutput &&
            !m.stopped &&
            !m.toolFailed && <small>{m.pending ? uiText('Running…') : uiText('Completed')}</small>}
        </>
      )}
    </details>
  )
}
