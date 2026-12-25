import { swatches } from '../shared/types'

const colors = new Map(Object.entries(swatches).map(([name, color]) => [name.toLowerCase(), color]))
/** A goal without a color is blue, as on the iPhone. */
export const goalColor = (color?: string) => colors.get(color || 'blue') ?? swatches.Blue

/** How far along a goal is, in its color. Empty without a plan. The words beside it say the number. */
export function GoalRing({
  color,
  fraction = 0,
  quiet,
  size = 18,
}: {
  color?: string
  fraction?: number
  quiet?: boolean
  size?: number
}) {
  return (
    <svg
      className="goal-ring"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      strokeWidth="2.5"
      aria-hidden="true"
      style={{ color: goalColor(color) }}
    >
      <circle cx="10" cy="10" r="8" stroke="var(--line)" />
      {fraction > 0 && (
        <circle
          cx="10"
          cy="10"
          r="8"
          stroke={quiet ? 'var(--muted)' : 'currentColor'}
          pathLength="1"
          strokeLinecap="round"
          strokeDasharray={Math.max(0.02, fraction) + ' 1'}
          transform="rotate(-90 10 10)"
        />
      )}
      <circle cx="10" cy="10" r="2.5" fill={quiet ? 'var(--muted)' : 'currentColor'} />
    </svg>
  )
}
