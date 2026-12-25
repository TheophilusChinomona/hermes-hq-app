import { memo, useId, type CSSProperties } from 'react'
import { linePartsFor, type LineRow } from '../shared/chatLines'

/** One row's piece of the line down a Bot's chats. The row's own button brightens it on hover. */
export const ChatLineMark = memo(function ChatLineMark(row: LineRow) {
  const id = useId()
  const parts = linePartsFor(row)
  if (!parts.length) return null
  const top = Math.min(1, Math.max(0.05, Math.min(7, row.height * 0.275) / row.height))
  return (
    <svg className="chat-line" width="24" height={row.height} aria-hidden="true">
      {parts.some((p) => p.fade) && (
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={row.height}>
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset={top} stopColor="currentColor" />
        </linearGradient>
      )}
      <g transform="translate(6 0)">
        {parts.map(({ d, dot, width, on, lit, cap, tone, fade }, i) => {
          const paint = fade ? `url(#${id})` : 'currentColor'
          const props = {
            className: tone,
            style: { '--on': on, '--lit': lit } as CSSProperties,
            fill: width ? 'none' : paint,
            ...(width
              ? { stroke: paint, strokeWidth: width, strokeLinecap: cap, strokeLinejoin: 'round' as const }
              : {}),
          }
          return dot ? (
            <circle key={i} cx={dot[0]} cy={dot[1]} r={dot[2]} {...props} />
          ) : (
            <path key={i} d={d} {...props} />
          )
        })}
      </g>
    </svg>
  )
})
