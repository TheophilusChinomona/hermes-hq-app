import { lazy, Suspense, useEffect, useState } from 'react'
import { errorText } from '../shared/identity'
import { tileName, tileReference, type Tile } from '../shared/tiles'
import type { FilePreview } from '../shared/types'
import { DocumentPreview } from './DocumentPreview'
import { releasePreview } from './MediaPlayer'
import { Feedback } from './ui'

const PdfPreview = lazy(() => import('./PdfPreview'))

/** A pinned PDF or office document, opened from Tiles. The small tile never downloads the whole file. */
export function PinnedDocument({ pin, remote }: { pin: Tile; remote: boolean }) {
  const [file, show] = useState<FilePreview>()
  const [error, fail] = useState('')
  const [tick, retry] = useState(0)
  useEffect(() => {
    let active = true,
      held: FilePreview | undefined
    show(undefined)
    fail('')
    window.hq
      .call('tilePreview', { ...tileReference(pin), media: true })
      .then((value) => {
        if (!active) return releasePreview(value)
        held = value
        show(value)
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
      releasePreview(held)
    }
  }, [pin.id, pin.profile, pin.value, tick])
  if (!file) return <Feedback loading={!error} error={error} reload={() => retry((n) => n + 1)} />
  return file.type === 'pdf' && file.data ? (
    <Suspense fallback={<Feedback loading />}>
      <PdfPreview data={file.data} name={tileName(pin)} />
    </Suspense>
  ) : (
    <DocumentPreview token={file.sourceId} name={file.name} remote={remote} />
  )
}
