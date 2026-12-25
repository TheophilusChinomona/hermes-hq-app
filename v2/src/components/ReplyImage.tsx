import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Attachment } from '../shared/types'
import { showFile, useHQ } from '../store'
import { replyPictures } from '../replyPictures'
import { InlineAttachment } from './InlineAttachment'

// A delivered picture appears in the reply. Until it loads, and whenever it
// can't, the file chip and its preview button remain in the same place.
type Props = {
  file: Attachment
  chatKey: string
  message: string
  related?: Attachment[]
  children: ReactNode
}

export function ReplyImage(props: Props) {
  const { chatKey, file, message } = props
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const sid = useHQ((s) => s.threads[chatKey]?.sid)
  const allowed = useHQ((s) => s.host?.engine !== 'openclaw')
  const epoch = useSyncExternalStore(replyPictures.subscribe, replyPictures.snapshot)
  if (!allowed) return <>{props.children}</>
  const cacheKey = JSON.stringify([epoch, profile, sid, message, file.path])
  return <ScopedPicture key={cacheKey} {...props} cacheKey={cacheKey} profile={profile} sid={sid} epoch={epoch} />
}

function ScopedPicture({
  file, chatKey, related, children, profile, sid, cacheKey, epoch,
}: Props & { profile?: string; sid?: string; cacheKey: string; epoch: number }) {
  const marker = useRef<HTMLDivElement>(null)
  const online = useHQ((s) => s.status === 'online')
  const path = file.path
  const [picture, show] = useState(() => replyPictures.peek(cacheKey))
  const [failed, fail] = useState(false)
  const [interacting, hold] = useState(false)
  const settled = !!picture || failed
  useEffect(() => {
    // A failed gateway read can succeed after reconnection.
    if (!online && !picture) fail(false)
  }, [online, picture])
  useEffect(() => {
    if (!marker.current || settled || !online || !profile || !sid || !path) return
    let active = true
    const observer = new IntersectionObserver(
      (entries) => {
        if (!active || !entries.at(-1)?.isIntersecting) return
        observer.disconnect()
        void replyPictures.read(cacheKey, epoch, async () => {
          const data = await window.hq.call('replyImage', { profile, sid, path })
          if (!data?.data || epoch !== replyPictures.snapshot()) return
          const image = new Image()
          image.src = data.data
          await image.decode()
          return { url: data.data, width: image.naturalWidth, height: image.naturalHeight }
        }, () => active).then((picture) => {
          if (!active) return
          if (picture) show(picture)
          else fail(true)
        })
      },
      { root: marker.current.closest('.transcript,.thread-log'), rootMargin: '600px 0px' },
    )
    observer.observe(marker.current)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [epoch, cacheKey, settled, online, profile, sid, path])
  if (picture && !failed && !interacting)
    return (
      <button
        className="photo-tile"
        data-link={path}
        onClick={() => showFile(file, undefined, chatKey, related)}
        aria-label={'Open ' + file.name}
      >
        <img
          src={picture.url}
          width={picture.width}
          height={picture.height}
          alt={file.name}
          onError={() => fail(true)}
        />
      </button>
    )
  return (
    <div
      ref={marker}
      onFocusCapture={() => hold(true)}
      onBlurCapture={(event) => {
        const el = event.currentTarget
        if (!el.contains(event.relatedTarget) && !el.querySelector('[aria-expanded="true"]')) hold(false)
      }}
    >
      <InlineAttachment file={file} chatKey={chatKey}>
        {children}
      </InlineAttachment>
    </div>
  )
}
