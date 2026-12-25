import { useEffect, useState } from 'react'
import { Eye, File } from 'lucide-react'
import { macOrWindows } from '../shared/computer'
import { uiText } from '../shared/localization'
import { drawnDocument } from '../shared/pictures'
import { toast, useHQ } from '../store'
import { Spinner } from './ui'

/** A Word, PowerPoint, Pages or other document: its first page, and the whole of it in Quick Look on a Mac. */
export function DocumentPreview({ token, name, remote }: { token?: string; name: string; remote?: boolean }) {
  const apple = useHQ((s) => s.host?.platform === 'darwin')
  const drawing = useHQ((s) => macOrWindows(s.host?.platform))
  const [page, show] = useState<string>()
  const [loading, wait] = useState(false)
  const [opening, open] = useState(false)
  const drawn = drawing && !!token && drawnDocument(name)
  useEffect(() => {
    show(undefined)
    if (!drawn || !token) return
    let active = true
    wait(true)
    window.hq
      .call('filePreview', { token })
      .then((picture) => {
        if (active) show(picture)
      })
      // Quick Look below reads the file again and says what went wrong.
      .catch(() => {})
      .finally(() => {
        if (active) wait(false)
      })
    return () => {
      active = false
    }
  }, [drawn, token])
  // There is no Quick Look on a PC, so the first page is only a picture there.
  if (!apple || !token)
    return page ? (
      <div className="unsupported document-preview">
        <div className="document-page">
          <img src={page} alt={uiText('First page')} />
        </div>
        <span>{uiText('This is the first page. Save a copy to read the whole document.')}</span>
      </div>
    ) : (
      <div className="unsupported">
        {loading ? <Spinner /> : <File size={48} />}
        <span>
          {loading
            ? ''
            : remote || !apple
              ? uiText('Preview unavailable. Save a copy to open this item.')
              : uiText('Preview unavailable. Open this item in Finder.')}
        </span>
      </div>
    )
  async function look() {
    if (opening) return
    open(true)
    try {
      await window.hq.call('filePreview', { token: token!, open: true })
    } catch (e) {
      toast(e)
    } finally {
      open(false)
    }
  }
  return (
    <div className="unsupported document-preview">
      {page ? (
        <button
          className="document-page"
          onClick={() => void look()}
          disabled={opening}
          aria-label={uiText('Open in Quick Look')}
        >
          <img src={page} alt={uiText('First page')} />
        </button>
      ) : loading ? (
        <Spinner />
      ) : (
        <File size={48} />
      )}
      <button className="secondary" disabled={opening} onClick={() => void look()}>
        {opening ? <Spinner /> : <Eye size={15} />}
        {uiText('Open in Quick Look')}
      </button>
      <span>
        {page
          ? uiText('This is the first page. Quick Look shows the whole document.')
          : loading
            ? ''
            : uiText('Quick Look can show this file, or save a copy to open it in another app.')}
      </span>
    </div>
  )
}
