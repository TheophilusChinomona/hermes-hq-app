import { useCallback, useId, useMemo } from 'react'
import { observeBlink } from './faceBlink'
import { playHQFace } from './hqFaceMotion'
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
  const drawingPose = head.theme === 'hq' ? undefined : activity
  const forward = front || (head.theme === 'hq' && !!activity)
  const drawing = useMemo(
    () => ({ __html: headMarkup(head, id, { size, pose: drawingPose, front: forward }) }),
    [key, id, size, drawingPose, forward],
  )
  const motion = useCallback((face: SVGSVGElement | null) => {
    if (!face) return
    const stop = playHQFace(face, activity, head.seed, head.theme)
    const unobserve = head.theme === 'hq' && !activity ? observeBlink(face) : undefined
    return () => {
      unobserve?.()
      stop()
    }
  }, [activity, head.seed, head.theme, drawing])
  return (
    <svg
      ref={!still ? motion : undefined}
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
