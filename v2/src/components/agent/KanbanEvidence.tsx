import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useEffect, useState } from 'react'
import { pretty, type CardEstimate, type TaskDetail } from '../../shared/agent'
import { errorText } from '../../shared/identity'
import { Feedback, Row, Section, useResource } from '../ui'

type Scope = { profile: string; board: string; id: string }
export type Estimates = Map<string, Promise<CardEstimate>>

export function Effort({ scope, task, estimates }: { scope: Scope; task: TaskDetail; estimates: Estimates }) {
  const key = JSON.stringify([scope.profile, scope.board, task.id, task.title, task.body])
  const [request, change] = useState(() => estimates.get(key))
  const [result, show] = useState<CardEstimate>()
  const [error, fail] = useState('')
  const [confirm, ask] = useState(false)
  useEffect(() => {
    let current = true
    request?.then(
      (v) => {
        if (current) show(v)
      },
      (e) => {
        // Keep a late failure with the card until its owner can see it.
        if (!current || estimates.get(key) !== request) return
        estimates.delete(key)
        change(undefined)
        fail(errorText(e))
      },
    )
    return () => {
      current = false
    }
  }, [request, key, estimates])
  useEffect(() => {
    if (!task.writable) ask(false)
  }, [task.writable])
  if (!task.writable && !request && !error) return null
  function estimate() {
    const call = window.hq.call('agentCardEstimate', { ...scope, revision: task.revision })
    estimates.set(key, call)
    change(call)
    fail('')
    show(undefined)
    ask(false)
  }
  return (
    <section className="agent-disclosure">
      {error && <p role="alert">{errorWords(error)}</p>}
      {request && !result ? (
        <p role="status">{uiText("Estimating effort…")}</p>
      ) : task.writable && confirm ? (
        <>
          <p>
            Send this card’s title and description to the Hermes estimation model? Model charges may apply.
          </p>
          <div className="agent-actions">
            <button className="secondary" onClick={() => ask(false)}>
              {uiText("Cancel")}
            </button>
            <button className="primary" onClick={estimate}>
              {uiText("Request estimate")}
            </button>
          </div>
        </>
      ) : (
        <>
          {result && (
            <p>
              {[
                result.complexity,
                result.tokens > 0 ? result.tokens.toLocaleString() + ' tokens' : '',
                result.model,
              ]
                .filter(Boolean)
                .join(' · ')}
              <br />
              {result.rationale}
            </p>
          )}
          {task.writable && (
            <button className="secondary" onClick={() => ask(true)}>
              {result ? uiText("Estimate again") : uiText("Estimate effort")}
            </button>
          )}
        </>
      )}
    </section>
  )
}

export async function evidenceData(file: File) {
  if (!file.size || file.size > 25 * 1024 * 1024) throw Error('Choose a nonempty file up to 25 MB.')
  if (!/[^.\s]/.test(file.name) || [...file.name].length > 200 || /[\\/\x00-\x1f]/.test(file.name))
    throw Error('Choose a file with a valid name of up to 200 characters.')
  return await new Promise<string>((resolve, reject) => {
    const read = new FileReader()
    read.onerror = read.onabort = () => reject(Error('Could not read this file.'))
    read.onload = () => resolve(String(read.result).split(',')[1])
    read.readAsDataURL(file)
  })
}

type Attachment = TaskDetail['files'][number]
const previewBytes = 75_000

function EvidencePreview({ scope, file, close }: { scope: Scope; file: Attachment; close: () => void }) {
  const read = useResource(async () => {
    const { name, data } = await window.hq.call('agentCardEvidence', { ...scope, file: file.id })
    const content = atob(data)
    if (name !== file.name || content.length !== file.size)
      throw Error('This file changed. Refresh the task before opening it again.')
    const bytes = new Uint8Array(content.length)
    for (let i = 0; i < content.length; i++) bytes[i] = content.charCodeAt(i)
    const image = /\.(png|jpe?g|webp|gif)$/i.test(name)
    const type = image
      ? 'image/' + name.split('.').pop()!.toLowerCase().replace(/^jpg$/, 'jpeg')
      : 'application/octet-stream'
    const shortened = bytes.length > previewBytes
    const text = /\.(csv|txt|log|md|json|ts|css|py|xml|ya?ml)$/i.test(name)
      ? new TextDecoder().decode(bytes.subarray(0, previewBytes), { stream: shortened })
      : undefined
    return { blob: new Blob([bytes], { type }), image, text, shortened }
  }, [scope.profile, scope.board, scope.id, file.id])
  const [url, setURL] = useState<string>()
  const preview = read.value
  // Only a mounted preview owns an object URL. A late reply after Close,
  // a removed file or a switch to a linked card must never allocate one.
  useEffect(() => {
    if (!preview) return
    const url = URL.createObjectURL(preview.blob)
    setURL(url)
    return () => URL.revokeObjectURL(url)
  }, [preview])
  return (
    <div className="agent-form kanban-evidence">
      <h3>{file.name}</h3>
      <Feedback {...read} />
      {preview?.image && url && <img alt={file.name} src={url} />}
      {preview?.text !== undefined && (
        <>
          <pre role="region" aria-label={'Preview of ' + file.name} tabIndex={0}>
            {preview.text}
          </pre>
          {preview.shortened && <p>{uiText("Preview shortened. Save the file to read it in full.")}</p>}
        </>
      )}
      <div className="agent-actions">
        <button className="secondary" onClick={close}>
          {uiText("Close preview")}
        </button>
        {url && (
          <a className="secondary" href={url} download={file.name}>
            {uiText("Save file")}
          </a>
        )}
      </div>
    </div>
  )
}

export function CardEvidence({
  scope,
  task,
  follow,
}: {
  scope: Scope
  task: TaskDetail
  follow: (id: string) => void
}) {
  const [selected, view] = useState<Attachment>()
  const preview =
    selected &&
    task.files.find(
      (file) =>
        file.id === selected.id &&
        file.name === selected.name &&
        file.size === selected.size &&
        file.at === selected.at,
    )
  useEffect(() => {
    if (selected && !preview) view(undefined)
  }, [selected, preview])
  return (
    <>
      {(['parents', 'children'] as const).map(
        (group) =>
          task[group].length > 0 && (
            <Section key={group} title={group === 'parents' ? uiText("Dependencies") : uiText("Dependent tasks")}>
              {task[group].map((link) => (
                <Row key={link.id} detail={pretty(link.status)} action={() => follow(link.id)}>
                  {link.title}
                </Row>
              ))}
            </Section>
          ),
      )}
      {task.files.length > 0 && (
        <Section title={uiText("Evidence")}>
          {task.files.map((file) => (
            <Row key={file.id} detail={file.size.toLocaleString() + ' bytes'} action={() => view(file)}>
              {file.name}
            </Row>
          ))}
        </Section>
      )}
      {preview && (
        <EvidencePreview key={preview.id} scope={scope} file={preview} close={() => view(undefined)} />
      )}
      <details className="agent-disclosure">
        <summary>{uiText("Activity ·")} {task.events.length}</summary>
        {task.events
          .slice()
          .reverse()
          .map((event) => (
            <Row key={event.id} detail={event.detail}>
              {pretty(event.kind)} · {new Date(event.at * 1000).toLocaleString()}
            </Row>
          ))}
      </details>
      <details className="agent-disclosure kanban-evidence">
        <summary>{uiText("Worker log")}</summary>
        {task.log ? (
          <pre role="region" aria-label={uiText("Worker log")} tabIndex={0}>
            {task.log}
          </pre>
        ) : (
          <p>{uiText("No worker log yet.")}</p>
        )}
      </details>
    </>
  )
}
