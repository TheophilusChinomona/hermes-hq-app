import { useEffect, useId, useState, type ReactNode } from 'react'
import { errorWords } from '../shared/errorWords'
import { Eye, EyeOff, SquarePlay } from 'lucide-react'
import { errorText } from '../shared/identity'
import { fitsPage } from '../shared/inlinePage'
import type { Attachment, ChatRef, FilePreview } from '../shared/types'
import { get, useHQ } from '../store'
import { inspectAttachment } from './inspectAttachment'
import { InlinePage, RunPageButton } from './InlinePage'
import { MediaPlayer, releasePreview } from './MediaPlayer'
import { TransferWords } from './TransferWords'
import { cancelTransfer, follow, newTransfer, useTransfers } from '../transfers'
import { Button, Spinner } from './ui'
import './inlineAttachment.css'

type Request = { file: Attachment; owner: ChatRef; run?: string }
type Result = { file: FilePreview; page?: string; interactive?: string } | { error: string }

// Clicking an inline preview is the same explicit read as opening the viewer.
// No document loads merely because a Bot mentioned a path in its reply.
// Delivered pictures have their own, narrower read in ReplyImage.
function Preview({ request, close }: { request: Request; close: () => void }) {
  const [result, show] = useState<Result>()
  const { file, owner, run } = request
  const [transfer, start] = useState('')
  const progress = useTransfers((s) => s.rows.find((row) => row.id === transfer))
  useEffect(() => {
    let active = true,
      opened: FilePreview | undefined
    const transfer = newTransfer()
    start(transfer)
    async function load() {
      const value = await follow(transfer, (id) => inspectAttachment(file, undefined, owner, id))
      if (!value) return
      if (!active) return releasePreview(value)
      opened = value
      if (run && (value.type !== 'text' || !value.data || value.truncated || !fitsPage(value.data)))
        throw Error('Ask the Bot for a complete HTML file under 2 MB.')
      if (!value.data || value.truncated) throw Error('Open the file to view it in full.')
      if (value.type === 'text' && file.mime === 'text/html') {
        if (run) {
          show({ file: value, interactive: value.data })
          return
        }
        const { staticPage } = await import('./TilePreview')
        if (active) show({ file: value, page: staticPage(value.data).text })
      } else if (['image', 'audio', 'video'].includes(value.type) && file.mime.startsWith(value.type + '/')) {
        show({ file: value })
      } else throw Error('Open the file to see the available preview.')
    }
    void load().catch((error) => {
      if (!active) return
      releasePreview(opened)
      opened = undefined
      show({ error: errorText(error) })
    })
    return () => {
      active = false
      cancelTransfer(transfer)
      releasePreview(opened)
    }
  }, [file, owner, run])
  if (!result)
    return progress?.late && progress.received ? (
      <small role="status">
        <TransferWords row={progress} />
      </small>
    ) : (
      <Spinner />
    )
  if ('error' in result) return <small role="alert">{errorWords(result.error)}</small>
  if (result.interactive) return <InlinePage source={result.interactive} name={file.name} />
  if (result.page)
    return (
      <iframe
        sandbox=""
        title={'Snapshot of ' + file.name}
        srcDoc={result.page}
        referrerPolicy="no-referrer"
        tabIndex={-1}
      />
    )
  if (result.file.type === 'image') return <img src={result.file.data} alt={file.name} />
  return <MediaPlayer file={file} preview={result.file} onDetach={close} />
}

export function InlineAttachment({
  file,
  chatKey,
  reply,
  folded,
  children,
}: {
  file: Attachment
  chatKey: string
  reply?: string
  /** A later copy of this page took over. One that is open here stays until it is closed. */
  folded?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [request, select] = useState<Request>()
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const sid = useHQ((s) => s.threads[chatKey]?.sid)
  const canPreview = useHQ((s) => s.host?.engine !== 'openclaw' || !file.id.startsWith('path:'))
  const same =
    request &&
    request.owner.profile === profile &&
    request.owner.sid === sid &&
    request.file.id === file.id &&
    request.file.mime === file.mime &&
    request.file.path === file.path &&
    (!request.run || request.run === reply)
  const visible = same && canPreview && !file.cached && !file.missing
  useEffect(() => {
    if (request && !visible) select(undefined)
  }, [request, visible])
  if (!profile || !canPreview || file.cached || file.missing || (folded && !visible)) return <>{children}</>
  const kind = file.mime === 'text/html' ? 'page' : file.mime.split('/')[0]
  const playable = kind === 'page' && reply && file.path
  const running = visible && !!request.run
  function open(run?: string) {
    const chat = get().threads[chatKey]
    if (chat?.profile === profile && chat.sid === sid)
      select({ file, owner: { profile: chat.profile, sid }, run })
  }
  const Icon = visible ? EyeOff : kind === 'audio' || kind === 'video' ? SquarePlay : Eye
  const label = visible ? 'Close ' + kind + ' preview' : 'Preview ' + kind + ' in chat'
  return (
    <div className="inline-attachment">
      <div className="inline-attachment-bar">
        {children}
        {playable && (
          <RunPageButton
            active={!!running}
            name={file.name}
            controls={id}
            onClick={() => (running ? select(undefined) : open(reply))}
          />
        )}
        {!running && (
          <Button
            icon={Icon}
            size={17}
            label={label}
            title={label + ' · ' + file.name}
            aria-description={file.name}
            aria-expanded={!!visible}
            aria-controls={visible ? id : undefined}
            onClick={() => {
              if (visible) return select(undefined)
              open()
            }}
          />
        )}
      </div>
      {visible && (
        <div className="inline-attachment-content" id={id}>
          <Preview key={request.run ? 'run' : 'preview'} request={request} close={() => select(undefined)} />
        </div>
      )}
    </div>
  )
}
