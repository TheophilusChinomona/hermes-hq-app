import { useEffect, useRef, useState } from 'react'
import { AudioLines, FileImage, FileText } from 'lucide-react'
import { observeHistoryImage } from '../historyImage'
import { uiText } from '../shared/localization'
import type { threadPreview } from '../shared/threadPreview'
import type { Attachment } from '../shared/types'

function Photo({ file, more }: { file: Attachment; more: number }) {
  const tile = useRef<HTMLSpanElement>(null)
  const [image, show] = useState<{ ticket: string; url: string }>()
  const ticket = file.url ? undefined : file.cached ? undefined : file.thumbnail
  useEffect(() => {
    if (ticket && tile.current)
      return observeHistoryImage(tile.current, ticket, (url) => show({ ticket, url }))
  }, [ticket])
  const url = file.url ?? (image?.ticket === ticket ? image?.url : undefined)
  return (
    <span ref={tile} className="thread-photo">
      {url ? <img src={url} alt="" loading="lazy" /> : <FileImage size={17} />}
      {more > 0 && <b>+{more}</b>}
    </span>
  )
}

/** A thread's opening photos, files and memo, small, inside its row in the main chat. The row opens the thread. */
export function ThreadPreview({ preview }: { preview: NonNullable<ReturnType<typeof threadPreview>> }) {
  const { photos, more, files, memo } = preview
  return (
    <span className="thread-media" aria-hidden="true">
      {!!photos.length && (
        <span className="thread-photos">
          {photos.map((file, i) => (
            <Photo key={file.id} file={file} more={i === photos.length - 1 ? more : 0} />
          ))}
        </span>
      )}
      {memo && (
        <span className="thread-file">
          <AudioLines size={14} />
          {uiText('Voice memo')}
        </span>
      )}
      {files.map((file, i) => (
        <span className="thread-file" key={file.id + i}>
          <FileText size={14} />
          <span className="ellipsis">{file.name}</span>
        </span>
      ))}
    </span>
  )
}
