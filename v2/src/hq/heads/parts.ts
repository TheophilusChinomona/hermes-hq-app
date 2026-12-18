// The app icon's own parts (design/icon/icon.svg), in its 1024 space, and the gem eyes every drawn face
// shares. Everything here is a constant or a number, so the markup can go through innerHTML.

export interface Paint { ink: string; accent: string; light: string; deep: string; paper: string }

// ---- the icon's own parts (design/icon/icon.svg) -------------------------------------------------------
export const FRAME = 'M350 0h324c101 0 151 0 205 17 60 22 106 68 128 128 17 54 17 104 17 205v324c0 101 0 151-17 205-22 60-68 106-128 128-54 17-104 17-205 17h-324c-101 0-151 0-205-17-60-22-106-68-128-128-17-54-17-104-17-205v-324c0-101 0-151 17-205 22-60 68-106 128-128 54-17 104-17 205-17z'
export const PANEL = 'M322 54h380c77 0 116 0 157 13 46 17 81 52 98 98 13 41 13 80 13 157v380c0 77 0 116-13 157-17 46-52 81-98 98-41 13-80 13-157 13h-380c-77 0-116 0-157-13-46-17-81-52-98-98-13-41-13-80-13-157v-380c0-77 0-116 13-157 17-46 52-81 98-98 41-13 80-13 157-13z'
export const DOME = 'M600 199c99 3 198 34 252 123 28 46 41 103 44 156 4 55-2 110-32 158-14 23-34 45-58 61-49 33-147 51-206 60-34 5-67 8-100 10-32 2-64 6-95 5-69-1-95-5-153-44-21-14-41-29-56-48-34-42-47-95-49-148-1-28 0-56 6-84 14-65 40-105 90-148 18-16 35-27 57-38 74-37 217-65 300-63z'
export const VISOR = 'M725 364c13-1 22-2 33-1 10 0 21 3 31 7 45 16 69 50 80 95 3 14 6 30 8 45 4 34-1 64-21 92-19 28-48 44-79 55-17 5-41 10-62 15-20 5-41 11-61 15-42 8-83 14-125 18-21 3-46 6-63 6-58 3-109-18-135-72-4-10-7-22-10-31-3-15-6-31-8-46-5-45 7-86 43-116 17-15 36-22 58-27 17-4 42-8 62-11 42-8 83-15 125-22 21-4 41-7 62-11 21-4 45-9 62-11z'
export const SHOULDERS = 'M205 1034l7-34c7-26 13-51 24-75 15-32 35-60 64-82 26-19 60-33 92-40 61-14 160-13 223-6 19 2 36 4 53 9 78 22 129 76 154 152 5 14 7 28 10 42l8 34z'
export const NECK = 'M410 728c26-20 163-25 186-6 11 9 4 28 6 40 2 9 3 17 6 24 3 7 13 16 10 20-4 7-43-1-63 0-19 1-37 4-55 7-18 3-37 8-55 13-18 6-45 25-53 20-10-6 3-67 6-78 3-14 0-31 12-40z'
export const SHOULDER_LIGHTS = 'M240 968c20-48 36-86 79-118 13-10 27-18 41-26-53 20-87 41-108 96-6 16-9 31-12 48zM352 858c64-25 136-50 205-54 23-1 47 1 71 2-24-4-47-8-71-8-24-1-48 3-72 8-49 11-89 28-133 52zM503 968c9-34 15-72 43-98 12-11 30-18 46-24 17-6 35-10 53-11 17-1 36 1 52 7 16 5 31 17 44 29 13 11 25 26 35 41 9 15 14 33 21 50-5-18-8-37-16-53-9-16-21-32-34-45-13-13-29-26-46-32-36-14-77-9-112 5-17 6-36 15-49 27-12 13-21 32-27 50-6 17-7 36-10 54z'
export const NECK_LIGHT_A = 'M522 772c9 1 17 1 26 0 41-1 35-9 49 32 1-4 2-9 2-13 0-29-16-30-39-27-13 2-25 4-38 8z'
export const NECK_LIGHT_B = 'M414 772c-9 14-13 30-11 46 10-14 15-29 11-46z'
// The jagged gloss under the dome's brow: the icon's signature mark, stamped on every head.
export const TUFT = 'M262 302l26-13 16-7 23-12 9-3 28-4-4-13 28 11 18 1-5-14 31 21 18 6 8 3-4-12 30 22 22 9 10 9 14 4 67 34 25 15-4 1-16-4-34 8 8-16-8-2-56 20 14-35-8-3-55 32 17-46-6-2-43 34 13-43-6-2-56 42 14-51-6-1-34 35 10-38-6-1-38 32 10-30-6 1-33 20 9-14-36 7z'
export const DOME_LIGHTS = 'M278 293c-7 4-15 7-22 11-36 20-66 55-82 93-6 15-9 32-12 48 6-15 12-31 19-45 22-43 61-76 97-107zM268 330c-9 7-18 14-26 22-22 27-32 61-38 94 13-30 26-61 45-89 6-9 13-18 19-27zM296 346c-32 26-50 57-62 96 20-33 41-64 62-96zM455 241c48-2 92-7 141 0 15 3 31 6 46 9-72-27-113-27-187-9zM566 252c39 10 77 18 115 33 9 4 18 8 27 12 9 4 18 9 26 14 18 9 34 21 50 33-15-14-29-27-46-39-9-5-18-10-27-15-52-28-87-33-145-38zM738 240c20 10 41 18 58 32 52 42 69 116 79 178 0-38-2-64-14-101-12-33-29-65-59-85-19-13-42-18-64-24zM860 634c-9 9-18 19-27 27-16 14-36 25-53 37 40-12 61-25 80-64z'

export const TAU = Math.PI * 2
export const n = (value: number) => Math.round(value)
export type Point = [number, number]
export const around = (count: number, at: (t: number) => Point): Point[] =>
  Array.from({ length: count }, (_, index) => at(index / count * TAU - Math.PI / 2))

export function cloud(): Point[] {
  const puffs: [number, number, number][] = [[-.58, -.02, .44], [-.14, -.36, .5], [.4, -.26, .44], [.72, .08, .36]]
  const origin: Point = [0, .12]
  return around(72, t => {
    const d: Point = [Math.cos(t), Math.sin(t)]
    let reach = 1 / Math.sqrt((d[0] / .98) ** 2 + (d[1] / .4) ** 2)
    for (const [cx, cy, r] of puffs) {
      const x = cx - origin[0], y = cy - origin[1], b = d[0] * x + d[1] * y, q = b * b - (x * x + y * y - r * r)
      if (q >= 0) reach = Math.max(reach, b + Math.sqrt(q))
    }
    return [origin[0] + d[0] * reach, origin[1] + d[1] * reach]
  })
}
export const superellipse = (w: number, h: number, power: number, count = 40) => around(count, t => {
  const c = Math.cos(t), s = Math.sin(t)
  return [Math.sign(c) * Math.abs(c) ** power * w, Math.sign(s) * Math.abs(s) ** power * h] as Point
})

export function wobble(points: Point[], seed: number, amount: number): Point[] {
  const a = seed % 997 / 997 * TAU, b = seed % 613 / 613 * TAU
  return points.map(([x, y]) => { const t = Math.atan2(y, x), k = 1 + amount * (Math.sin(3 * t + a) * .6 + Math.sin(5 * t + b) * .4); return [x * k, y * k] })
}
/** A closed Catmull-Rom spline through the points, as a path and as a dense outline to cut highlights from. */
export function spline(p: Point[]): { d: string; dense: Point[] } {
  const count = p.length, dense: Point[] = []
  let d = `M${n(p[0][0])} ${n(p[0][1])}`
  for (let i = 0; i < count; i++) {
    const p0 = p[(i - 1 + count) % count], p1 = p[i], p2 = p[(i + 1) % count], p3 = p[(i + 2) % count]
    const c1: Point = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2: Point = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(p2[0])} ${n(p2[1])}`
    for (let step = 0; step < 6; step++) {
      const t = step / 6, u = 1 - t
      dense.push([u ** 3 * p1[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t ** 3 * p2[0], u ** 3 * p1[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t ** 3 * p2[1]])
    }
  }
  return { d: d + 'Z', dense }
}

// ---- faces: drawn around the visor's centre, at the icon's size ---------------------------------------
export const LEFT: Point = [-115, 31], RIGHT: Point = [162, -18]
export const iconEyes = (c: Paint) => `<g transform="translate(-595 -534)"><path d="M553 556a73 111-7 1 1-145 18 73 111-7 1 1 145-18z" fill="${c.accent}"/><path d="M454 458a73 111-7 0 1 97 90 260 260 0 0 1-97-90z" fill="${c.light}"/><path d="M554 584a73 111-7 1 1-142-70 73 111-7 0 0 142 70z" fill="${c.deep}"/><ellipse cx="446" cy="516" rx="25" ry="31" fill="#FFF"/><ellipse cx="480" cy="554" rx="10" ry="11" fill="#FFF"/><ellipse cx="533" cy="614" rx="10" ry="11" fill="#FFF"/><path d="M817 509a60 110-7 1 1-120 14 60 110-7 1 1 120-14z" fill="${c.accent}"/><path d="M730 412a60 110-7 0 1 85 86 240 240 0 0 1-85-86z" fill="${c.light}"/><path d="M818 543a60 110-7 1 1-117-86 60 110-7 0 0 117 86z" fill="${c.deep}"/><ellipse cx="730" cy="466" rx="22" ry="29" fill="#FFF"/><ellipse cx="763" cy="504" rx="9" ry="10" fill="#FFF"/><ellipse cx="801" cy="568" rx="10" ry="11" fill="#FFF"/></g>`
