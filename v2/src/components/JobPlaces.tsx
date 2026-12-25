import { useState } from 'react'
import { deliveryPlaces, historyOnly, pickPlace, placeTicked } from '../shared/jobDelivery'
import { uiText } from '../shared/localization'

/** Ticks one or more places for a job's results. A place the list doesn't know is kept and can be typed. */
export function JobPlaces({
  value,
  change,
  places,
  needsHome = [],
  failed,
}: {
  value: string
  change: (value: string) => void
  places: Map<string, string>
  needsHome?: [string, string][]
  failed?: () => void
}) {
  const [typing, type] = useState(false)
  // "origin" is where the job was made. The rest are exact chats, written by code.
  const rows = [
    ...places,
    ...deliveryPlaces(value)
      .filter((place) => !places.has(place))
      .map((place): [string, string] => [place, place === 'origin' ? uiText('Where it was created') : place]),
  ]
  // A platform already in use, by itself or through one of its chats, needs nothing.
  const chosen = deliveryPlaces(value)
  const homeless = needsHome
    .filter(([id]) => !chosen.some((place) => place === id || place.startsWith(id + ':')))
    .map(([, name]) => name)
  const list =
    homeless.length < 2
      ? homeless.join('')
      : homeless.slice(0, -1).join(', ') + ' ' + uiText('and') + ' ' + homeless.at(-1)
  const chats = rows.filter(([place]) => place.startsWith('bot-chat:'))
  const tick = ([place, label]: [string, string]) => (
    <label key={place}>
      <input
        type="checkbox"
        checked={!!value.trim() && placeTicked(value, place)}
        onChange={() => change(pickPlace(value, place))}
      />
      {label}
    </label>
  )
  return (
    <fieldset className="job-cell job-places">
      <legend>{uiText('Send Results To')}</legend>
      <div>
        {rows.filter((row) => !chats.includes(row)).map(tick)}
        <label>
          <input
            type="checkbox"
            checked={typing}
            aria-expanded={typing}
            onChange={(event) => {
              type(event.target.checked)
              if (!event.target.checked && !value.trim()) change(historyOnly)
            }}
          />
          {uiText('Custom destinations…')}
        </label>
      </div>
      {typing && (
        <label>
          {uiText('Destinations')}
          <input
            className="field"
            maxLength={256}
            value={value}
            placeholder="inbox, telegram"
            onChange={(event) => change(event.target.value)}
          />
          <small>{uiText('Separate multiple configured targets with commas.')}</small>
        </label>
      )}
      {chats.length > 0 && (
        <div role="group" aria-label={uiText('Bot Chats')}>
          <small>
            {uiText('Bot Chats')} · {uiText('The bot gets each result in its chat and can act on it.')}
          </small>
          {chats.map(tick)}
        </div>
      )}
      {list && (
        <small>
          {(homeless.length === 1
            ? uiText('%@ needs a home channel first: send /sethome in the chat that should get results.')
            : uiText('%@ need a home channel first: send /sethome in the chat that should get results.')
          ).replace('%@', () => list)}
        </small>
      )}
      {failed && (
        <small>
          {uiText('Couldn’t load the other places.')}{' '}
          <button type="button" className="secondary" onClick={failed}>
            {uiText('Try again')}
          </button>
        </small>
      )}
      <small>{uiText('Every result is also kept in the job’s run history.')}</small>
    </fieldset>
  )
}
