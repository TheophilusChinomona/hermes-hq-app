import { useEffect, useState } from 'react'
import { FileText, Link, MapPinOff, X } from 'lucide-react'
import { uiText } from '../shared/localization'
import { picturePreview } from '../shared/artifacts'
import type { SharedFile } from '../shared/macShare'
import { sharedLinks } from '../shared/shareDirectory'
import { formatBytes } from './Message'
import { Button, Row, Section } from './ui'

function Thumbnail({ ticket, file }: { ticket: string; file: SharedFile }) {
  const [url, show] = useState<string>()
  useEffect(() => {
    let active = true
    void window.hq.call('macShare', { action: 'thumbnail', ticket, key: file.key }).then(
      (answer) => {
        if (active) show(answer.thumbnail)
      },
      () => {},
    ) // The icon stays.
    return () => {
      active = false
    }
  }, [ticket, file.key])
  return (
    <span className="share-thumb">
      {url ? <img src={url} alt="" /> : <FileText size={20} aria-hidden="true" />}
    </span>
  )
}

/** What a share brings: its links and files, with a picture where the system can draw one. */
export function SharedPreview({
  ticket,
  message,
  files,
  disabled,
  remove,
}: {
  ticket: string
  message: string
  files: SharedFile[]
  disabled: boolean
  remove: (key: string) => void
}) {
  const links = sharedLinks(message)
  const pictures = files.some((file) => picturePreview(file.name))
  if (!links.length && !files.length) return null
  return (
    <Section title={uiText('Shared items')}>
      {links.map(({ href, host }) => (
        <Row
          key={href}
          leading={
            <span className="share-thumb">
              <Link size={18} aria-hidden="true" />
            </span>
          }
          detail={href}
        >
          {host}
        </Row>
      ))}
      {files.map((file) => (
        <Row
          key={file.key}
          leading={<Thumbnail ticket={ticket} file={file} />}
          detail={formatBytes(file.bytes)}
          right={
            <Button
              plain
              icon={X}
              label={uiText('Remove') + ' ' + file.name}
              disabled={disabled}
              onClick={() => remove(file.key)}
            />
          }
        >
          {file.name}
        </Row>
      ))}
      {pictures && (
        <p className="hint share-privacy">
          <MapPinOff size={14} aria-hidden="true" />
          {uiText('Sent without location or camera details')}
        </p>
      )}
    </Section>
  )
}
