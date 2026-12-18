import { useId, useMemo } from 'react'
import { headKey, type Head } from '../hq/heads/head'
import { headMarkup } from '../hq/heads/render'
import type { FaceActivity } from '../shared/faceActivity'
import './themedFace.css'

interface Props {
  head: Head
  size: number
  working: boolean
  still: boolean
  front: boolean
  className: string
  pose?: FaceActivity
}

export function ThemedFace({ head, size, working, still, front, className, pose }: Props) {
  const id = useId()
  const activity = pose ?? (working ? 'thinking' : undefined)
  // Polling creates new profile objects. Keep the rendered picture and its
  // animation in place when the drawing itself hasn't changed.
  const key = headKey(head)
  const drawing = useMemo(
    () => ({ __html: headMarkup(head, id, { size, pose: activity, front }) }),
    [key, id, size, activity, front],
  )
  return (
    <svg
      className={['face themed-face', still ? 'still' : working ? 'working' : '', className].join(' ')}
      data-theme={head.theme}
      data-face-color={head.color}
      data-activity={activity}
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      aria-hidden="true"
      dangerouslySetInnerHTML={drawing}
    />
  )
}
