import { ThemedFace } from './ThemedFace'
import { observeBlink } from './faceBlink'
import { memo, useId, useEffect, useState, type CSSProperties } from 'react'
import { faceActivity, type FaceActivity } from '../shared/faceActivity'
import type { Bot, Face as Appearance, Thread } from '../shared/types'
import { hash, mainBotProfile } from '../shared/identity'
import { useHQ } from '../store'
import { inkEyes, inkFill } from '../hq/heads/hq'
import { INK } from '../hq/heads/robot'

export const faceSize = { inline: 22, header: 24 } as const

// Rounded silhouettes are drawn in a 64 point square. The eyes have a shared
// transform origin so a blink never moves the body or changes row geometry.
const paths: Record<string, string> = {
  blob: 'M32 2C48 2 61 14 62 30C63 47 51 62 33 62C14 62 2 49 2 33C2 16 15 2 32 2Z',
  square: 'M12 7Q6 7 6 15L6 49Q6 57 14 57L50 57Q58 57 58 49V15Q58 7 50 7Z',
  sparkle: 'M25 7Q32 -3 39 7L46 18L57 25Q67 32 57 39L46 46L39 57Q32 67 25 57L18 46L7 39Q-3 32 7 25L18 18Z',
  clover: 'M32 9C46 -2 63 13 55 29C69 41 55 62 38 56C26 69 6 58 9 42C-5 33 1 13 16 14C19 8 25 6 32 9Z',
  heart: 'M32 12C15 0 0 14 1 29C2 39 12 46 26 57Q32 62 38 57C52 46 62 39 63 29C64 14 49 0 32 12Z',
  flower:
    'M22 11C24 0 40 0 42 11C55 5 64 21 55 29C67 36 58 53 47 49C45 64 28 66 24 54C11 62 0 49 8 39C-5 32 0 16 13 17Q15 10 22 11Z',
  drop: 'M12 22C22 4 26 1 32 1C38 1 43 7 53 24C64 42 52 61 32 61C11 61 1 42 12 22Z',
  cloud:
    'M11 25C9 11 24 4 34 10C47 5 58 15 56 25C66 33 60 49 49 49C43 58 31 60 24 55C12 58 2 49 4 39C0 33 4 27 11 25Z',
  pill: 'M24 8H40C54 8 63 19 63 32C63 45 54 56 40 56H24C10 56 1 45 1 32C1 19 10 8 24 8Z',
  triangle: 'M22 9Q32 -3 42 9L60 42Q67 58 50 59H14Q-3 58 4 42Z',
  house: 'M8 26L26 7Q32 1 38 7L56 26Q59 29 59 34V50Q59 58 51 58H13Q5 58 5 50V34Q5 29 8 26Z',
  sun: 'M27 5Q32 -3 37 5L42 12L52 10Q58 10 57 17L55 26L62 31Q66 36 59 40L51 44L51 54Q50 62 43 58L35 54L28 61Q23 66 19 58L17 49L7 48Q-1 47 4 40L10 32L4 24Q0 17 8 16L18 16L20 7Q22 2 27 5Z',
  hexagon: 'M23 5Q32 0 41 5L55 14Q61 17 61 25V39Q61 47 55 50L41 59Q32 64 23 59L9 50Q3 47 3 39V25Q3 17 9 14Z',
}
// Draw the pose in the same area as the idle eyes. Motion can be disabled
// without losing the difference between a request, an error and a reply.
function Expression({ pose, y }: { pose: FaceActivity; y: number }) {
  let eyes
  switch (pose) {
    case 'reading':
      eyes = <path d="M-9 1v5 M4 1v5 M-10 10h16" />
      break
    case 'searching':
      eyes = (
        <>
          <circle cx="-3" cy="-1" r="7" />
          <path d="M2 4l6 6" />
        </>
      )
      break
    case 'browsing':
      eyes = (
        <>
          <circle cx="-7" cy="0" r="5" />
          <circle cx="7" cy="0" r="5" />
          <path d="M-2 0h4" />
        </>
      )
      break
    case 'messaging':
      eyes = <path d="M-10 -6h20v10H0l-6 5V4h-4z" />
      break
    case 'writing':
      eyes = <path d="M-10 7h10 M-6 1L5 -10l4 4L-2 5l-5 1z" />
      break
    case 'running':
      eyes = <path d="M-9 -6l6 6-6 6 M3 -6l6 6-6 6" />
      break
    case 'creating':
      eyes = <path d="M-4 -9Q-4 -1 -11 0Q-4 1 -4 9Q-4 1 3 0Q-4 -1 -4 -9 M7 -8v6 M4 -5h6" />
      break
    case 'replying':
      eyes = <path d="M-9 -1v2 M0 -5v10 M9 -1v2" />
      break
    case 'asking':
      eyes = <path d="M-6 -5C-5 -13 7 -12 6 -5Q6 -2 2 0L0 2V3 M0 9h.1" />
      break
    case 'failure':
      eyes = <path d="M-10 -7l6 6m0 -6l-6 6 M4 -7l6 6m0 -6l-6 6 M-7 8Q0 1 7 8" />
      break
    case 'success':
      eyes = <path d="M-11 -2l4 -4 4 4 M3 -2l4 -4 4 4 M-7 4Q0 11 7 4" />
      break
    case 'thinking':
      eyes = <path d="M-10 -2v6 M3 -6v6 M-5 9h9" />
      break
  }
  return (
    <g
      className="face-expression"
      transform={'translate(32 ' + y + ')'}
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {eyes}
    </g>
  )
}

export const Face = memo(function Face({
  bot,
  size = 36,
  front = false,
  working = false,
  thread,
  pose: explicitPose,
  still = false,
  className = '',
}: {
  bot: Appearance & Partial<Pick<Bot, 'id' | 'usesDefaultFace'>>
  size?: number
  front?: boolean
  working?: boolean
  thread?: Thread
  pose?: FaceActivity
  still?: boolean
  className?: string
}) {
  const { shape, color, image } = bot
  const automatic = bot.usesDefaultFace && bot.id && !image && size >= 32
  const main = useHQ((s) => (automatic ? mainBotProfile(s.bots, s.prefs.newChatKey?.profile) === bot.id : false))
  const id = useId()
  const [, refresh] = useState(0)
  const until = explicitPose !== undefined ? undefined : thread?.faceResult?.until
  useEffect(() => {
    if (!until || until <= Date.now()) return
    const timer = setTimeout(() => refresh((n) => n + 1), until - Date.now() + 1)
    return () => clearTimeout(timer)
  }, [until])
  const pose = explicitPose !== undefined ? explicitPose : faceActivity(thread)
  if (image)
    return (
      <img
        src={image}
        alt=""
        draggable="false"
        width={size}
        height={size}
        className={'face photo ' + (working && !still ? 'working ' : '') + className}
      />
    )
  if (bot.head)
    return (
      <ThemedFace head={automatic ? { ...bot.head, accentDot: main } : bot.head} size={size} working={working} still={still} front={front}
        className={className} pose={pose} />
    )
  const tilt = shape === 'triangle' ? -21 : shape === 'pill' ? -15 : shape === 'square' ? -19 : -23
  const eyeY = shape === 'heart' || shape === 'triangle' ? 34 : 30
  const delay = -(hash(color + shape) % 5300)
  const black = color === '#000000' || color.toUpperCase() === INK
  const fill = black ? inkFill : color
  const ink = black ? inkEyes : '#fcfcfc#ffffff'.includes(color.toLowerCase()) ? '#0c0c0c' : '#101010'
  return (
    <svg
      ref={still || pose || working ? undefined : observeBlink}
      className={['face', working && !still ? 'working' : '', still ? 'still' : '', className].join(' ')}
      data-face-color={black ? 'ink' : undefined}
      data-activity={pose}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      style={{ '--blink': delay + 'ms' } as CSSProperties}
    >
      <defs>
        <linearGradient id={id} x1=".46" x2=".58" y1=".4" y2="1">
          <stop stopColor={fill} />
          <stop offset="1" stopColor={fill} />
        </linearGradient>
      </defs>
      <g className="face-body">
        <g transform={`rotate(${front ? 0 : pose ? -8 : tilt} 32 32)`}>
          <path d={paths[shape] || paths.blob} fill={`url(#${id})`} />
          {pose ? (
            <g color={ink}>
              <Expression pose={pose} y={eyeY + 2} />
            </g>
          ) : (
            <g transform={front ? 'translate(0 0)' : 'translate(10 -5)'}>
              <g className="eyes" fill={ink}>
                <rect
                  x={front ? 22 : 21.5}
                  y={eyeY - 6}
                  width={front ? 6 : 6.6}
                  height={front ? 13 : 14}
                  rx="3.25"
                />
                <rect
                  x={front ? 36 : 36.5}
                  y={eyeY - 6}
                  width={front ? 6 : 6.6}
                  height={front ? 13 : 14}
                  rx="3.25"
                />
              </g>
            </g>
          )}
        </g>
      </g>
    </svg>
  )
})
export const UserFace = memo(function UserFace({ size = 36, src }: { size?: number; src?: string }) {
  const id = useId()
  if (src) return <img src={src} alt="" className="face photo" width={size} height={size} />
  return (
    <svg className="face photo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2=".15" y1="0" y2="1">
          <stop stopColor="#313450" />
          <stop offset=".36" stopColor="#ac6d78" />
          <stop offset=".56" stopColor="#ffb48f" />
          <stop offset="1" stopColor="#47435c" />
        </linearGradient>
      </defs>
      <rect fill={`url(#${id})`} width="64" height="64" />
      <circle cx="39" cy="30" r="8" fill="#ffdfb2" />
      <path fill="#685574" d="M0 35L14 27L28 38L52 26L64 33V64H0Z" />
      <path fill="#303249" d="M0 39L16 34L27 24L46 41L57 35L64 39V64H0Z" />
      <path fill="#e4c4bd" d="M18 33L27 24L36 32L30 30L28 33L25 29Z" />
      <path fill="#464461" d="M0 42Q19 39 64 44V64H0Z" />
      <path fill="#24253b" d="M0 41L30 49L64 42V64H0Z" />
    </svg>
  )
})
