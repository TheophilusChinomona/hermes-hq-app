import { placeTone, placeFor } from '../icons/catalog'
import { forwardRef } from 'react'
import type { LucideIcon } from 'lucide-react'
import { hqPlaces, navigationArt, type HQPlace } from '../navigationArt'

// Render both weights so focus and menu state use the button's real ARIA state.
function navigationIcon(place: HQPlace): LucideIcon {
  const tone = placeTone(place)
  return forwardRef(function NavigationIcon({ size = 20, ...props }, ref) {
    return (
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fillRule="evenodd"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        data-hq-icon={place}
        data-hq-tone={tone}
        {...props}
      >
        {[false, true].map((selected) => (
          <g key={String(selected)} data-solid={selected}>
            {navigationArt(place, selected).map((layer, i) => (
              <path key={i} {...layer} />
            ))}
          </g>
        ))}
      </svg>
    )
  })
}

/** Jobs while one runs: the clock's face becomes a three-quarter ring that turns, as on iPhone. */
export const JobsRunningIcon: LucideIcon = forwardRef(function JobsRunningIcon({ size = 20, ...props }, ref) {
  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-hq-icon="jobs"
      data-hq-tone={placeTone('jobs')}
      data-running
      {...props}
    >
      {[false, true].map((selected) => (
        <g key={String(selected)} data-solid={selected}>
          <path {...navigationArt('jobs', selected)[0]} />
          <path
            className="spin"
            d="M12 4.75A8.45 8.45 0 1 1 3.55 13.2"
            stroke="currentColor"
            fill="none"
            strokeWidth={selected ? 2.45 : 1.85}
            style={{ transformOrigin: '12px 13.2px', transformBox: 'view-box' }}
          />
        </g>
      ))}
    </svg>
  )
})
export const navigationIcons = Object.fromEntries(hqPlaces.map((id) => [id, navigationIcon(id)])) as Record<
  HQPlace,
  LucideIcon
>
export function pinIcon(id: string, fallback: LucideIcon) {
  const place = placeFor(id)
  return place ? navigationIcons[place] : fallback
}
