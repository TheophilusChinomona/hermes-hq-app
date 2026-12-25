import { Copy, Download } from 'lucide-react'
import { errorText } from '../shared/identity'
import { fillWords } from '../shared/hermesUpdate'
import { uiText } from '../shared/localization'
import { toast } from '../store'
import { Button, copy, Row } from './ui'

const visible = 400
/** What an update, check or backup printed, with Copy and Save for all of it. `details` lead a copy when it failed. */
export function CommandOutput({
  title,
  lines,
  details = [],
}: {
  title: string
  lines: string[]
  details?: string[]
}) {
  if (!lines.length) return null
  const text = [...details.filter(Boolean), ...lines].join('\n')
  const save = () =>
    window.hq.call('export', { name: title + '.txt', content: text }).then(
      (saved) => {
        if (saved) toast(uiText('Output saved'))
      },
      (error) => toast(errorText(error)),
    )
  return (
    <>
      <Row
        detail={
          lines.length > visible
            ? fillWords(
                uiText('Showing the latest %1$@ of %2$@ lines'),
                String(visible),
                String(lines.length),
              )
            : undefined
        }
        right={
          <>
            <Button
              plain
              size={16}
              icon={Copy}
              label={uiText(details.length ? 'Copy Details' : 'Copy output')}
              onClick={() => void copy(text)}
            />
            <Button
              plain
              size={16}
              icon={Download}
              label={uiText('Save output…')}
              onClick={() => void save()}
            />
          </>
        }
      >
        {uiText('Output')}
      </Row>
      <pre className="update-log" tabIndex={0}>
        {lines.slice(-visible).join('\n')}
      </pre>
    </>
  )
}
/** What to run on the gateway computer when Hermes can't update itself there. */
export function UpdateCommand({ command }: { command: string }) {
  return (
    <>
      <Row
        detail={uiText('Run this on the gateway computer to update Hermes.')}
        right={
          <button type="button" className="secondary" onClick={() => void copy(command)}>
            {uiText('Copy Command')}
          </button>
        }
      >
        {uiText('Update command')}
      </Row>
      <pre className="update-log" tabIndex={0}>
        {command}
      </pre>
    </>
  )
}
