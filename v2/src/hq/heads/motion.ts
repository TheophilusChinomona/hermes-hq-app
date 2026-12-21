// Authored Shapes routines, exported from the same FaceRoutines as the phone
// and tablet by scripts/export-face-motion.sh. No user or message data.
import motion from './hq-motion.json' with { type: 'json' }
import { seededRandom, type HeadTheme } from './head'
import type { FaceActivity } from '../../shared/faceActivity'

type Clip = (typeof motion)['thinking'][number]
const degree = Math.PI / 180
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const round = (n: number) => Math.round(n * 1000) / 1000

// Each key contains seconds, the curve arriving at that key, and the channels.
// Evaluate x first so a spring's overshoot and the short pauses survive sampling.
function sample(keys: number[][], time: number) {
  const index = keys.findIndex(([at]) => at > time)
  if (index < 0) return keys.at(-1)!.slice(2)
  if (!index) return keys[0].slice(2)
  const a = keys[index - 1], b = keys[index]
  const [x1, y1, x2, y2] = motion.easing[b[1]]
  const t = (time - a[0]) / (b[0] - a[0])
  const cubic = (u: number, p: number, q: number) =>
    3 * u * (1 - u) * ((1 - u) * p + u * q) + u ** 3
  let lo = 0, hi = 1
  for (let i = 0; i < 13; i++) {
    const mid = (lo + hi) / 2
    if (cubic(mid, x1, x2) < t) lo = mid
    else hi = mid
  }
  const k = cubic((lo + hi) / 2, y1, y2)
  return a.slice(2).map((v, i) => v + (b[i + 2] - v) * k)
}

// As in FaceLoop, the gaze leads the head. Filter the combined look in
// world space so a turn doesn't push the eyes back the way they just came.
function spring(hz: number, dt: number, value: number) {
  const w = 2 * Math.PI * hz, decay = Math.exp(-w * dt)
  let velocity = 0, previous = value
  return (next: number) => {
    const target = (previous + next) / 2
    previous = next
    const distance = value - target, impulse = velocity + w * distance
    value = target + (distance + impulse * dt) * decay
    velocity = (velocity - w * impulse * dt) * decay
    return value
  }
}

function target(clip: Clip, t: number) {
  const [x, y, roll, turn, tip, squash] = sample(clip.body, t)
  const [across, down, lids, wide, tilt] = sample(clip.eyes, t)
  return [x, y, roll, turn, tip, squash, turn + 34 * across, tip + 26 * down, wide, tilt, lids]
}

// Compute transforms once per clip, then let Chromium interpolate them. The
// shell and its accent stay together. Each eye rolls over the same small dome
// as in HeadView, narrowing and disappearing independently on a full turn.
function frames(clip: Clip, theme: HeadTheme) {
  const steps = Math.ceil(clip.length * 30), dt = clip.length / steps
  const start = target(clip, 0)
  const second = [6.8, 6.8, 4.8, 4.8, 4.8, 6.8, 9.5, 9.5, 8, 7.2]
  const filters = [4.4, 4.4, 2.8, 2.8, 2.8, 4.4, 6.2, 6.2, 5.2, 4.6].map((hz, i) => {
    const a = spring(hz, dt, start[i]), b = spring(second[i], dt, start[i])
    return (v: number) => b(a(v))
  })
  const body: Keyframe[] = [], left: Keyframe[] = [], right: Keyframe[] = []
  let last = start
  for (let i = 0; i <= steps; i++) {
    const raw = target(clip, i * dt)
    // All clips end in the same pose they began in (modulo a complete spin).
    const u = clamp((i * dt - clip.length + .25) / .25)
    const settle = u * u * (3 - 2 * u)
    const pose = raw.map((v, j) => (filters[j]?.(v) ?? v) * (1 - settle) + v * settle)
    const [x, y, roll, turn, tip, squash, look, dip, wide, tilt, lids] = pose
    const stretch = squash - .04 * Math.tanh(Math.abs(y - last[1]) / dt)
    const lean = .12 * Math.tanh(((last[2] - roll) + (last[3] - turn) * .5) * degree / (dt * 3))
    const sx = (1 + stretch) * (1 - .36 * Math.sin(turn * degree) ** 2)
    const sy = (1 - stretch) * (1 - .36 * Math.sin(tip * degree) ** 2)
    if (theme !== 'hq') {
      // Map the native loop into each drawing’s coordinate system. The
      // tile, shadow and Robot shoulders stay put. Keep Matrix gaze on
      // whole LEDs and step the Pixel and Dots displays.
      const jelly = theme === 'shape'
      const amount = jelly ? 1 : theme === 'robot' ? .56 : theme === 'glyph' ? .85 : .42
      const stepped = theme === 'pixel' || theme === 'dots'
      const quantize = (n: number) => stepped ? Math.round(n / 16) * 16 : round(n)
      const angle = theme === 'pixel' ? 0 : round(roll * amount)
      const dx = x * 540 * amount + (theme === 'glyph' ? 42 * Math.sin(look * degree) : 0)
      const dy = y * 540 * amount + (theme === 'glyph' ? 36 * Math.sin(dip * degree) : 0)
      const scaleX = round(1 + (sx - 1) * amount)
      const scaleY = round(1 + (sy - 1) * amount)
      body.push({
        transform: `translate(${quantize(dx)}px, ${quantize(dy)}px) rotate(${angle}deg) matrix(${scaleX},0,${round(lean * amount)},${scaleY},0,0)`,
        easing: stepped ? 'steps(1)' : 'linear',
      })
      const matrix = theme === 'matrix'
      const range = theme === 'pixel' ? 18 : jelly ? 65 : 40
      const gaze = Math.sin(look * degree)
      const tiltY = Math.sin(dip * degree)
      const across = matrix ? Math.round(gaze) : quantize(gaze * range)
      const down = matrix ? Math.round(tiltY) : quantize(tiltY * range * .7)
      const open = matrix || theme === 'dots' ? 1 : round(Math.max(.2, 1 + wide * .12 - .8 * clamp(lids)))
      left.push({
        transform: `translate(${across}px, ${down}px) scaleY(${open})`,
        easing: matrix || stepped ? 'steps(1)' : 'linear',
      })
      last = pose
      continue
    }
    body.push({
      transform: `translate(${round(x * 638)}px, ${round(y * 638)}px) rotate(${round(roll)}deg) `
        + `translateY(281px) matrix(${round(sx)},0,${round(lean)},${round(sy)},0,0) translateY(-281px)`,
    })
    const yaw = look * degree, pitch = dip * degree
    for (const side of [-1, 1]) {
      const dx = side * 67.5, depth = 104 * Math.cos(pitch)
      const z = depth * Math.cos(yaw) - dx * Math.sin(yaw)
      const near = 1 / (1 - z / 1595)
      const px = (dx * Math.cos(yaw) + depth * Math.sin(yaw)) * near - dx * .07
      const py = 104 * Math.sin(pitch) * near
      const facing = Math.cos(yaw) * Math.cos(pitch) - side * .24 * Math.sin(yaw)
      const shut = clamp(side < 0 ? lids : (lids + last[10]) / 2)
      const w = Math.max(.22, Math.abs(facing)) * (1 + .16 * shut)
      const h = Math.max(.185, Math.cos(pitch) * (1 + .16 * wide + side * .075 * tilt) * (1 - .9 * shut))
      const angle = 5 * Math.tanh((look - last[6]) / 10) + 2 * tilt
      const eye = side < 0 ? left : right
      eye.push({
        transform: `translate(${round(px)}px, ${round(py + 30 * (1 - h) * shut)}px) rotate(${round(angle)}deg) scale(${round(w)}, ${round(h)})`,
        opacity: round(clamp((facing - .05) / .25)),
      })
    }
    last = pose
  }
  return theme === 'hq' ? [body, left, right] : [body, left]
}

const cache = new WeakMap<Clip, Map<HeadTheme, Keyframe[][]>>()
export function routines(activity: FaceActivity, seed: number, theme: HeadTheme = 'hq') {
  const random = seededRandom(seed)
  const clips = motion[activity].slice()
  let next = 0
  // Shuffle once per Bot so its different portraits stay in step.
  for (let i = clips.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[clips[i], clips[j]] = [clips[j], clips[i]]
  }
  return () => {
    const clip = clips[next++ % clips.length]
    let variants = cache.get(clip)
    if (!variants) cache.set(clip, variants = new Map())
    let tracks = variants.get(theme)
    if (!tracks) variants.set(theme, tracks = frames(clip, theme))
    return { tracks, duration: clip.length * 1000 }
  }
}
