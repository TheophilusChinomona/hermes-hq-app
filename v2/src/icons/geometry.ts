const clamp = (x: number) => Math.max(0, Math.min(1, x))
export function ease(t: number, a: number, b: number) {
  const x = clamp((t - a) / (b - a))
  return x * x * (3 - 2 * x)
}
export const wave = (t: number, a: number, b: number) => Math.sin(Math.PI * clamp((t - a) / (b - a))) ** 2
export const round = (n: number) => +n.toFixed(3)
export const turn = (degrees: number, x = 12, y = 12) => `rotate(${round(degrees)} ${x} ${y})`
export const shift = (x: number, y: number) => `translate(${round(x)} ${round(y)})`

export function path(d: string, width = 0, transform = '') {
  return {
    d,
    stroke: width ? 'currentColor' : 'none',
    fill: width ? 'none' : 'currentColor',
    strokeWidth: width,
    transform,
  }
}

export function oval(x: number, y: number, w: number, h = w) {
  return `M${round(x - w)} ${round(y)}a${w} ${h} 0 1 0 ${2 * w} 0a${w} ${h} 0 1 0 ${-2 * w} 0Z`
}

// A round-ended stroke expressed as a closed shape so it can also punch a
// transparent eye through the selected face, even above tinted glass.
export function pill(x: number, y: number, r: number, half: number, ry = r) {
  return `M${round(x - r)} ${round(y - half)}a${r} ${ry} 0 0 1 ${2 * r} 0v${round(2 * half)}a${r} ${ry} 0 0 1 ${-2 * r} 0Z`
}

export function box(x: number, y: number, w: number, h: number, r: number) {
  return `M${x + r} ${y}h${round(w - 2 * r)}q${r} 0 ${r} ${r}v${round(h - 2 * r)}q0 ${r} ${-r} ${r}h${round(2 * r - w)}q${-r} 0 ${-r} ${-r}v${round(2 * r - h)}q0 ${-r} ${r} ${-r}Z`
}
export function scale(k: number, x = 12, y = 12, vertical = k) {
  return shift(x, y) + ` scale(${round(k)} ${round(vertical)}) ` + shift(-x, -y)
}
export function flare(x: number, y: number, r: number) {
  const v = round(r * 0.14)
  return `M${x} ${y - r}q${v} ${r - v} ${r} ${r}q${v - r} ${v} ${-r} ${r}q${-v} ${v - r} ${-r} ${-r}q${r - v} ${-v} ${r} ${-r}Z`
}
export const frame = box(2.3, 3.25, 19.4, 17.5, 5.3)
export function ink(selected: boolean, t: number) {
  const line = (d: string, transform = '') => path(d, selected ? 2.38 : 1.84, transform)
  const fill = (d: string, transform = '') => path(d, 0, transform)
  const solid = (d: string, transform = '') => path(d, selected ? 0 : 1.84, transform)
  const dot = (x: number, y: number, r = 1.25, transform = '') => fill(oval(x, y, r), transform)
  const beat = (delay = 0, length = 0.61) => wave(t, 0.035 + delay, 0.035 + delay + length)
  const spin = (start = 0.08, end = 0.9) => 360 * ease(t, start, end)
  const tilt = (angle: number, x = 12, y = 12) =>
    turn(angle * wave(t, 0.04, 0.61) - angle * 0.32 * wave(t, 0.55, 0.96), x, y)
  const breathe = (x: number, y: number, i = 0) => scale(1 + 0.32 * beat(i * 0.13), x, y)
  return { line, fill, solid, dot, beat, spin, tilt, breathe }
}
