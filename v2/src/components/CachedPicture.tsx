import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Attachment } from '../shared/types'
import { showFile } from '../store'

/** A picture in a saved chat. It appears when this Mac kept what was shown before. Otherwise its name stays. */
export function CachedPicture({
  file,
  chatKey,
  children,
}: {
  file: Attachment
  chatKey?: string
  children: ReactNode
}) {
  const [url, show] = useState<string>()
  const marker = useRef<HTMLDivElement>(null)
  const { id } = file
  useEffect(() => {
    if (!marker.current) return
    let active = true
    const seen = new IntersectionObserver(
      (entries) => {
        if (!active || !entries.at(-1)?.isIntersecting) return
        seen.disconnect()
        void window.hq
          .call('offlinePicture', { id })
          .then((data) => {
            if (active) show(data)
          })
          .catch(() => {})
      },
      { root: marker.current.closest('.transcript,.thread-log'), rootMargin: '600px 0px' },
    )
    seen.observe(marker.current)
    return () => {
      active = false
      seen.disconnect()
    }
  }, [id])
  if (!url) return <div ref={marker}>{children}</div>
  return (
    <button
      className="photo-tile"
      aria-label={'Open ' + file.name}
      onClick={() => showFile({ ...file, cached: undefined, path: undefined, url }, undefined, chatKey)}
    >
      <img src={url} alt={file.name} onError={() => show(undefined)} />
    </button>
  )
}
