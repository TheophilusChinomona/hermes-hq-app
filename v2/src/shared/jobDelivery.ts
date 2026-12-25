// Where a job sends its results: places joined with commas, exactly as the gateway and the iPhone keep them.

export const historyOnly = 'local'
/** The chosen places, in order, once each. Nothing chosen means the result is only kept. */
export function deliveryPlaces(value: string) {
  const places = [
    ...new Set(
      value
        .split(',')
        .map((place) => place.trim())
        .filter(Boolean),
    ),
  ]
  return places.length ? places : [historyOnly]
}
/** Ticks or clears one place. Keeping the output only is a choice of its own, and what is left when nothing else is ticked. */
export function pickPlace(value: string, place: string) {
  if (place === historyOnly) return historyOnly
  const others = deliveryPlaces(value).filter((item) => item !== historyOnly)
  const next = others.includes(place) ? others.filter((item) => item !== place) : [...others, place]
  return next.length ? next.join(',') : historyOnly
}
/** Ticked as shown. Beside a real place, keeping the output says nothing more. */
export function placeTicked(value: string, place: string) {
  const places = deliveryPlaces(value)
  return place === historyOnly ? places.length === 1 && places[0] === historyOnly : places.includes(place)
}
