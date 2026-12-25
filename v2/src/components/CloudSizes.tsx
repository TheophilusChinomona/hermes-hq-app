import { CircleCheck, Circle } from 'lucide-react'
import {
  cloudSize,
  dollars,
  hasScreen,
  sizeChats,
  sizeName,
  sizeSpecs,
  stoppedCost,
} from '../shared/cloudPrices'
import { uiText } from '../shared/localization'

/** What each agent size includes and costs, side by side. The size with Screen has its own wide card. */
export function CloudSizes({
  choices,
  value,
  current,
  change,
}: {
  choices: string[]
  value: string
  /** The size an agent has now, when changing it. */
  current?: string
  change: (size: string) => void
}) {
  const listed =
    current && !choices.some((key) => key.toLowerCase() === current.toLowerCase())
      ? [current, ...choices]
      : choices
  const sizes = [...listed.filter((key) => !hasScreen(key)), ...listed.filter(hasScreen)]
  return (
    <fieldset className="cloud-sizes">
      <legend className="field-label">{uiText('Size')}</legend>
      <div>
        {sizes.map((key) => {
          const size = cloudSize(key)
          const now = !!current && key.toLowerCase() === current.toLowerCase()
          const on = value === key
          return (
            <label key={key} data-wide={hasScreen(key) || undefined}>
              <input
                type="radio"
                name="cloud-size"
                className="sr-only"
                value={key}
                checked={on}
                required
                disabled={!choices.includes(key)}
                aria-label={sizeName(key)}
                onChange={() => change(key)}
              />
              <span>
                <strong>{sizeName(key)}</strong>
                {hasScreen(key) && <em>{uiText('Screen')}</em>}
                {now && <em>{uiText('Now')}</em>}
                {on ? <CircleCheck size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}
              </span>
              {size && (
                <>
                  <small>{sizeSpecs(size)}</small>
                  <small>{sizeChats(size)}</small>
                  {hasScreen(key) && (
                    <small>
                      {uiText(
                        'Its own desktop and browser. Watch it work, and take over for a login or a payment.',
                      )}
                    </small>
                  )}
                  <span className="cloud-price">
                    <strong>{dollars(size.perDay)}</strong> {uiText('a day while it runs')}
                  </span>
                  <small>{stoppedCost(size)}</small>
                </>
              )}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
