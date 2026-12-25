// A place on Apple's map, drawn as a picture. Positions are fractions of the world's
// Mercator map, and `per` is how much of it one point of the picture covers.
export type PlaceView = { x: number; y: number; per: number; width: number; height: number; dark?: boolean }
export type Spot = { x: number; y: number }

const degrees = Math.PI / 180
export function spotAt(latitude: number, longitude: number): Spot {
  const sin = Math.sin(Math.max(-85, Math.min(85, latitude)) * degrees)
  return { x: (longitude + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) }
}
/** The scale that shows this many degrees of latitude from top to bottom. */
export const scaleFor = (latitude: number, span: number, height: number) =>
  span / 360 / Math.cos(Math.max(-85, Math.min(85, latitude)) * degrees) / height

// The same steps and ends as the iPhone app's map.
export const startSpan = 0.012
export function zoomed(latitude: number, height: number, per: number, closer: boolean) {
  const [least, most] = [scaleFor(latitude, 0.001, height), scaleFor(latitude, 60, height)]
  return Math.max(least, Math.min(most, closer ? per / 2 : per * 2))
}
/** The center after dragging the picture by this many points. */
export const dragged = (center: Spot, per: number, dx: number, dy: number): Spot => ({
  x: (((center.x - dx * per) % 1) + 1) % 1,
  y: Math.max(0, Math.min(1, center.y - dy * per)),
})

export function placeView(value: unknown): PlaceView | undefined {
  const v = (value && typeof value === 'object' ? value : {}) as PlaceView
  const within = (n: unknown, from: number, to: number) => typeof n === 'number' && n >= from && n <= to
  if (
    !within(v.x, 0, 1) ||
    !within(v.y, 0, 1) ||
    !within(v.per, 1e-10, 1e-2) ||
    !within(v.width, 80, 1000) ||
    !within(v.height, 80, 600)
  )
    return
  return {
    x: v.x,
    y: v.y,
    per: v.per,
    width: Math.round(v.width),
    height: Math.round(v.height),
    dark: v.dark === true,
  }
}
