import { useEffect, useId, useState, type ReactNode } from 'react'
import { Eye, EyeOff, SquarePlay } from 'lucide-react'
import { errorText } from '../shared/identity'
import type { Attachment, ChatRef, FilePreview } from '../shared/types'
import { get, useHQ } from '../store'
import { inspectAttachment } from './inspectAttachment'
import { MediaPlayer, releasePreview } from './MediaPlayer'
import { Button, Spinner } from './ui'
import './inlineAttachment.css'

type Request = { file: Attachment; owner: ChatRef }
type Result = { file: FilePreview; page?: string } | { error: string }

// Clicking an inline preview is the same explicit read as opening the viewer.
// No document loads merely because a Bot mentioned a path in its reply.
// Delivered pictures have their own, narrower read in ReplyImage.
function Preview({ request, close }: { request: Request; close: () => void }) {
  const [result, show] = useState<Result>()
  const { file, owner } = request
  useEffect(() => {
    let active = true,
      opened: FilePreview | undefined
    async function load() {
      const value = await inspectAttachment(file, undefined, owner)
      if (!active) return releasePreview(value)
      opened = value
      if (!value.data || value.truncated) throw Error('Open the file to view it in full.')
      if (value.type === 'text' && file.mime === 'text/html') {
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
      releasePreview(opened)
    }
  }, [file, owner])
  if (!result) return <Spinner />
  if ('error' in result) return <small role="alert">{result.error}</small>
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
  children,
}: {
  file: Attachment
  chatKey: string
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
    request.file.path === file.path
  const visible = same && canPreview && !file.cached && !file.missing
  useEffect(() => {
    if (request && !visible) select(undefined)
  }, [request, visible])
  if (!profile || !canPreview || file.cached || file.missing) return <>{children}</>
  const kind = file.mime === 'text/html' ? 'page' : file.mime.split('/')[0]
  const Icon = visible ? EyeOff : kind === 'audio' || kind === 'video' ? SquarePlay : Eye
  const label = visible ? 'Close ' + kind + ' preview' : 'Preview ' + kind + ' in chat'
  return (
    <div className="inline-attachment">
      <div className="inline-attachment-bar">
        {children}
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
            const chat = get().threads[chatKey]
            if (chat?.profile === profile && chat.sid === sid) select({ file, owner: { profile, sid } })
          }}
        />
      </div>
      {visible && (
        <div className="inline-attachment-content" id={id}>
          <Preview request={request} close={() => select(undefined)} />
        </div>
      )}
    </div>
  )
}
