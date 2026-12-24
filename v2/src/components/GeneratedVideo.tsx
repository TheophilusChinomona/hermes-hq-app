import { useEffect, useRef, useState } from 'react'
import { Download, Play } from 'lucide-react'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import type { FilePreview } from '../shared/types'
import { toast } from '../store'
import { MediaPlayer, releasePreview } from './MediaPlayer'
import { Spinner } from './ui'

/** A video still on its maker's website. Nothing is fetched until it is asked for. */
export function WebVideo({ url, title }: { url: string; title: string }) {
  const [preview, show] = useState<FilePreview>()
  const [busy, wait] = useState<'play' | 'save'>()
  const [error, fail] = useState('')
  const open = useRef<FilePreview>(undefined)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      releasePreview(open.current)
    }
  }, [])
  const run = async (kind: 'play' | 'save') => {
    if (busy) return
    wait(kind)
    fail('')
    try {
      if (kind === 'save') {
        if (await window.hq.call('webVideoSave', { url })) toast('Video saved.')
        return
      }
      const next = await window.hq.call('webVideoOpen', { url })
      if (!live.current) return releasePreview(next)
      open.current = next
      show(next)
    } catch (e) {
      if (live.current) fail(errorText(e))
    } finally {
      if (live.current) wait(undefined)
    }
  }
  const close = () => {
    releasePreview(open.current)
    open.current = undefined
    show(undefined)
  }
  return (
    <div className="generated-video">
      {preview && <MediaPlayer file={{ id: url, name: title, mime: 'video/mp4', bytes: preview.size }} preview={preview} onDetach={close} />}
      <div className="result-actions">
        {!preview && (
          <button className="secondary" disabled={!!busy} aria-busy={busy === 'play'} onClick={() => void run('play')}>
            {busy === 'play' ? <Spinner size={14} /> : <Play size={14} />} {uiText('Play video')}
          </button>
        )}
        <button className="secondary" disabled={!!busy} aria-busy={busy === 'save'} onClick={() => void run('save')}>
          {busy === 'save' ? <Spinner size={14} /> : <Download size={14} />} {uiText('Save video')}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
