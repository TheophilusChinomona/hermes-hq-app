import { useState } from 'react'
import { Copy, FileText, Share } from 'lucide-react'
import type { LinkedView } from '../shared/linkedBots'
import { uiText } from '../shared/localization'
import {
  defaultTranscript,
  transcriptFilename,
  transcriptFormats,
  type TranscriptFormat,
} from '../shared/transcript'
import { shareText, toast, useHQ } from '../store'
import type { LinkedAct } from './linkedReading'
import { Dialog, Row, Section, Select, Spinner, Toggle } from './ui'

/** Save or share a whole linked chat. Its own gateway supplies the older messages. */
export function LinkedExport({
  name,
  title,
  act,
  close,
}: {
  name: string
  title: string
  act: LinkedAct
  close: () => void
}) {
  const [options, change] = useState(defaultTranscript)
  const [busy, wait] = useState(false)
  const nativeShare = useHQ((s) => s.host?.platform === 'darwin' || typeof navigator.share === 'function')
  async function run(plain: boolean) {
    if (busy) return
    wait(true)
    try {
      const { format, redact } = options
      const view: LinkedView | undefined = await act({ action: 'transcript', format, redact, plain })
      const content = view?.read?.transcript
      if (!content) return
      if (plain) return await shareText(content)
      const file = transcriptFilename(redact ? 'Conversation' : name + ' conversation', format)
      if (await window.hq.call('export', { name: file, content })) toast(uiText('Conversation exported'))
    } catch (error) {
      toast(error)
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog label={uiText('Share')} header className="share-dialog" onClose={close}>
      <div className="dialog-body">
        <Section title={title}>
          <Row
            right={
              <Select
                label={uiText('File format')}
                value={options.format}
                options={Object.entries(transcriptFormats)}
                change={(format) => change({ ...options, format: format as TranscriptFormat })}
              />
            }
          >
            {uiText('File format')}
          </Row>
          <Row
            detail={uiText(
              'Hide likely keys, email addresses, phone numbers and filenames. Review the result before sharing.',
            )}
            right={
              <Toggle
                label={uiText('Redact sensitive details')}
                disabled={busy}
                on={options.redact}
                change={(redact) => change({ ...options, redact })}
              />
            }
          >
            {uiText('Redact sensitive details')}
          </Row>
          <Row
            icon={FileText}
            detail={uiText('Save as %@').replace('%@', () => transcriptFormats[options.format])}
            action={busy ? undefined : () => void run(false)}
            right={busy ? <Spinner /> : undefined}
          >
            {uiText('Export conversation')}
          </Row>
          <Row
            icon={nativeShare ? Share : Copy}
            detail={uiText('Readable text and attachment names only')}
            action={busy ? undefined : () => void run(true)}
          >
            {nativeShare ? uiText('Share conversation…') : uiText('Copy conversation')}
          </Row>
        </Section>
      </div>
    </Dialog>
  )
}
