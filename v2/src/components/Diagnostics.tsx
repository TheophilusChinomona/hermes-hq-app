import { computerText } from '../computerText'
import { useEffect, useState } from 'react'
import { ClipboardCopy, Download, Share } from 'lucide-react'
import type { DiagnosticRow, DiagnosticsRequest, ErrorGroup } from '../shared/diagnostics'
import { fillWords } from '../shared/hermesUpdate'
import { uiText } from '../shared/localization'
import { toast, useHQ } from '../store'
import { copy, Dialog, Feedback, Row, Section, Toggle, useResource } from './ui'

const when = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
/** HQ's own health on this Mac: what to copy or send with a bug report. */
export function DiagnosticsDialog({ close }: { close: () => void }) {
  const mac = useHQ((s) => s.host?.platform === 'darwin')
  const page = useResource(() => window.hq.call('diagnostics', { action: 'read' }), [], true)
  useEffect(() => {
    window.addEventListener('focus', page.reload)
    return () => window.removeEventListener('focus', page.reload)
  }, [])
  const send = (q: DiagnosticsRequest) => void window.hq.call('diagnostics', q).catch(toast)
  const value = page.value
  const [marked, mark] = useState(false)
  useEffect(() => {
    if (!marked) return
    const timer = setTimeout(() => mark(false), 2000)
    return () => clearTimeout(timer)
  }, [marked])
  const log = (change: { detailed?: boolean; performance?: boolean }) =>
    void window.hq
      .call('diagnostics', { action: 'logging', ...change })
      .then((next) => next && page.reloadWith(next))
      .catch(toast)
  const row = (item: DiagnosticRow, i: number) => (
    <Row
      key={i}
      right={
        <small className="diagnostic-value">
          {item.args ? fillWords(uiText(item.value), ...item.args) : uiText(item.value)}
        </small>
      }
    >
      {uiText(item.label)}
    </Row>
  )
  const problem = (item: ErrorGroup, i: number) => (
    <Row
      key={i}
      detail={[item.count > 1 && '×' + item.count, item.at && fillWords(uiText('last %@'), when(item.at))]
        .filter(Boolean)
        .join(' · ')}
    >
      <span className="diagnostic-text">{item.message}</span>
    </Row>
  )
  return (
    <Dialog
      label={uiText('Diagnostics')}
      header
      className="diagnostics-dialog"
      onClose={close}
      footer={
        <>
          <button className="secondary" disabled={!value} onClick={() => send({ action: 'save' })}>
            <Download size={14} /> {uiText('Save Logs…')}
          </button>
          {mac && (
            <button className="secondary" disabled={!value} onClick={() => send({ action: 'share' })}>
              <Share size={14} /> {uiText('Share Logs…')}
            </button>
          )}
          <button className="primary" disabled={!value} onClick={() => value && void copy(value.text)}>
            <ClipboardCopy size={14} /> {uiText('Copy Diagnostics')}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <p>
          {uiText(
            'Copy this and send it with a bug report. Passwords, tokens, cookies and web-address details are removed, but error text is included, so read it before you share it.',
          )}
        </p>
        {value && (
          <p className="hint">
            {value.lastCrash
              ? fillWords(
                  uiText(
                    value.crashes === 1
                      ? '%1$@ crash record, latest %2$@. No messages or passwords are in the log.'
                      : '%1$@ crash records, latest %2$@. No messages or passwords are in the log.',
                  ),
                  String(value.crashes),
                  when(value.lastCrash),
                )
              : computerText(
                  'HQ keeps a log of what it did and any crashes on this Mac. No messages or passwords are in it.',
                )}
          </p>
        )}
        {(!value || page.error) && <Feedback {...page} />}
        {value && (
          <Section title={uiText('Troubleshooting')}>
            {value.logging.performance !== undefined && (
              <Row
                right={
                  <Toggle
                    label={uiText('Send Performance Logs to Hermes')}
                    on={value.logging.performance}
                    change={(performance) => log({ performance })}
                  />
                }
                detail={uiText(
                  'Timings and connection events go only to the computer that runs Hermes, never anyone else, with no message content.',
                )}
              >
                {uiText('Send Performance Logs to Hermes')}
              </Row>
            )}
            <Row
              right={
                <Toggle
                  label={uiText('Detailed Logging')}
                  on={value.logging.detailed}
                  change={(detailed) => log({ detailed })}
                />
              }
              detail={computerText(
                'Every request, reply step and send, in this Mac’s log, so problems can be traced afterwards.',
              )}
            >
              {uiText('Detailed Logging')}
            </Row>
            {value.logging.performance && (
              <Row
                detail={uiText('Flags this moment in the log on the computer that runs Hermes.')}
                right={
                  <button
                    className="secondary"
                    onClick={() =>
                      void window.hq
                        .call('diagnostics', { action: 'mark' })
                        .then(() => mark(true))
                        .catch(toast)
                    }
                  >
                    {uiText(marked ? 'Marked' : 'Mark a Slow Moment')}
                  </button>
                }
              >
                {uiText('Performance Log')}
              </Row>
            )}
          </Section>
        )}
        {value?.sections.map((section) => (
          <Section key={section.title} title={uiText(section.title)}>
            {section.rows.map(row)}
            {section.list && (
              <>
                <Row className="diagnostic-heading">{uiText(section.list.title)}</Row>
                {section.list.rows.length ? (
                  section.list.rows.map(row)
                ) : (
                  <Row>{uiText(section.list.empty)}</Row>
                )}
              </>
            )}
          </Section>
        ))}
        {value && (
          <Section title={uiText('Recent errors')}>
            {value.errors.length ? value.errors.map(problem) : <Row>{uiText('None since launch')}</Row>}
            {value.earlier.length > 0 && (
              <>
                <Row className="diagnostic-heading">{uiText('Before the last launch')}</Row>
                {value.earlier.map(problem)}
              </>
            )}
          </Section>
        )}
        {!!value?.reports.length && (
          <Section title={uiText('Crash reports')}>
            {value.reports.map((report, i) => (
              <div className="diagnostic-report" key={i}>
                <strong>
                  {uiText(report.kind)} · {when(report.at)}
                </strong>
                <pre>{report.text}</pre>
              </div>
            ))}
          </Section>
        )}
      </div>
    </Dialog>
  )
}
