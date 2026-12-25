import type { LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { artifactThumbs } from '../artifactThumbs'
import { pagePreview, picturePreview, type ArtifactThumbnail } from '../shared/artifacts'
import type { Attachment } from '../shared/types'
import { staticPage } from './TilePreview'

// A row's small square shows the top of the page large enough to recognise.
const pageWidth = (box: number) => (box < 60 ? 200 : 640)

export function hasThumb(file: Attachment) {
  return (
    !file.cached &&
    !file.missing &&
    !file.roomFile &&
    !!file.path &&
    (picturePreview(file.path) || pagePreview(file.path))
  )
}

// A still, script-free copy of the page, drawn small. It never takes focus or clicks.
function PageFace({ html, box, blank }: { html: string; box: number; blank: () => void }) {
  const page = useMemo(() => staticPage(html), [html])
  useEffect(() => {
    if (page.needsRun) blank()
  }, [page])
  if (page.needsRun) return null
  return (
    <iframe
      title=""
      tabIndex={-1}
      aria-hidden
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={page.text}
      style={{ width: pageWidth(box), transform: `scale(${box / pageWidth(box)})` }}
    />
  )
}

/** The file's own picture once its row is on screen, and its icon until then. */
export function ArtifactThumb({
  file,
  profile,
  sid,
  time,
  icon: Icon,
  size,
  revision,
  gone,
}: {
  file: Attachment
  profile: string
  sid: string
  time: number
  icon: LucideIcon
  size: number
  revision: number
  /** The picture itself is gone, not just out of reach. */
  gone?: () => void
}) {
  const path = file.indexed?.path ?? file.path ?? ''
  const source = file.indexed?.sid ?? sid
  const key = JSON.stringify([profile, source, path, time, revision])
  const box = useRef<HTMLSpanElement>(null)
  const [shown, show] = useState<{ key: string; value?: ArtifactThumbnail | null }>()
  const [visible, view] = useState(false)
  const [width, measure] = useState(0)
  const own = file.url?.startsWith('data:image/') ? file.url : undefined
  const enabled = !own && hasThumb(file) && !!source
  useEffect(() => {
    if (!enabled || !box.current) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        view(entry.isIntersecting)
        measure(entry.boundingClientRect.width)
      },
      { rootMargin: '120px 0px' },
    )
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [enabled])
  useEffect(() => {
    if (!enabled || !visible) return
    const cached = artifactThumbs.peek(key)
    if (cached !== undefined) return show({ key, value: cached })
    const owner = {}
    let live = true
    void artifactThumbs.want(key, { profile, sid: source, path }, owner).then((value) => {
      if (!live) return
      show({ key, value })
      if (value?.type === 'missing') gone?.()
    })
    return () => {
      live = false
      artifactThumbs.drop(key, owner)
    }
  }, [key, visible, enabled])
  const value = shown?.key === key ? shown.value : undefined
  const none = () => show({ key, value: null })
  return (
    <span ref={box} className="file-thumb" data-kind={own ? 'image' : value?.type}>
      {own ? (
        <img alt="" src={own} />
      ) : value?.type === 'image' ? (
        <img alt="" src={value.data} onError={none} />
      ) : // A page outside the visible rows gives its document back.
      value?.type === 'page' && visible && width ? (
        <PageFace html={value.data} box={width} blank={none} />
      ) : (
        <Icon size={size} />
      )}
    </span>
  )
}
