import { useEffect, useState } from 'react'
import { Eye, File } from 'lucide-react'
import { uiText } from '../shared/localization'
import { drawnDocument } from '../shared/pictures'
import { toast, useHQ } from '../store'
import { Spinner } from './ui'

/** A Word, PowerPoint, Pages or other document: its first page, and the whole of it in Quick Look. */
export function DocumentPreview({ token, name, remote }: { token?: string; name: string; remote?: boolean }) {
  const apple = useHQ((s) => s.host?.platform === 'darwin')
  const [page, show] = useState<string>()
  const [loading, wait] = useState(false)
  const [opening, open] = useState(false)
  const drawn = apple && !!token && drawnDocument(name)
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
  if (!apple || !token)
    return (
      <div className="unsupported">
        <File size={48} />
        <span>
          {remote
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
