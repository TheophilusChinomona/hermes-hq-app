// HQ navigation drawings. All coordinates are in a 24 × 24 square. Time runs from
// 0 to 1 for a single tap. The iOS asset build samples these same vector poses.
import { path, ease, wave, round, turn, shift, oval, pill } from './icons/geometry'
import { groups, type HQPlace } from './icons/catalog'
import { drawPreferences } from './icons/preferences'
import { drawControl } from './icons/controls'
import { drawComposer } from './icons/composer'
import { drawPlace } from './icons/places'
export { hqPlaces, type HQPlace } from './icons/catalog'
export const frameCount = 64
export const duration = frameCount / 60

function belongsTo<T extends object>(group: T, id: HQPlace): id is keyof T & HQPlace {
  return Object.hasOwn(group, id)
}

export function navigationArt(place: HQPlace, selected: boolean, t = 0, running = false) {
  if (t >= 1) t = 0
  const width = selected ? 2.45 : 1.85
  switch (place) {
    case 'bots': {
      // Six soft lobes and a curious, slightly tilted pair of eyes.
      const face =
        'M12 3.85C15.5 .6 21 3.9 20.05 8.5C24 10.15 23.6 16.4 19.2 17.2C18.65 21.9 13.2 23.5 10.4 20.1C6.6 22.6 1.95 19.2 3.2 14.95C-.35 12.4 1 6.9 5.3 6.45C6.05 3.2 9.1 2.25 12 3.85Z'
      const glance = ease(t, 0.16, 0.36) - ease(t, 0.64, 0.88)
      const blink = wave(t, 0.02, 0.19) + wave(t, 0.69, 0.84)
      const eyes = [9.35, 15.05]
        .map((x) =>
          pill(
            x + 1.55 * glance,
            11.65 + 0.45 * glance,
            1.22,
            1.44 * (1 - blink),
            round(1.22 - 0.67 * blink),
          ),
        )
        .join('')
      const tilt = turn(-12 + 19 * glance - 4 * wave(t, 0.78, 0.98))
      return [
        path(face + (selected ? eyes : ''), selected ? 0 : width, tilt),
        path(selected ? '' : eyes, 0, tilt),
      ]
    }
    case 'sessions': {
      // One continuous outline keeps the unread cutout from leaving stray strokes.
      const bubble =
        'M2 11C2 5.9 6 3 12 3S22 5.9 22 11S18 19 12 19Q10.4 19 8.95 18.65L4.4 21.2Q3.4 21.7 3.65 20.5L4.45 16.6Q2 14.55 2 11Z'
      const dots = [7.75, 12, 16.25]
        .map((x, i) => {
          const u = t - i * 0.079
          return oval(x, 11 - 2.2 * (wave(u, 0.04, 0.36) + wave(u, 0.42, 0.76)), 1.2)
        })
        .join('')
      return [
        path(bubble + (selected ? dots : ''), selected ? 0 : width),
        path(selected ? '' : dots),
      ]
    }
    case 'jobs': {
      // The twin alarm bells answer each other as the minute hand sweeps.
      const ring = 13 * wave(t, 0.48, 0.96) * Math.sin(12 * Math.PI * t)
      const hand = 360 * ease(t, 0.065, 0.74)
      const bells = 'M2.1 6.5Q3.05 3.3 6.5 2.7M17.5 2.7Q20.95 3.3 21.9 6.5'
      return [
        path(bells, selected ? 3.15 : 2.35, turn(ring, 12, 13.2)),
        path(running ? '' : oval(12, 13.2, 8.45), width),
        path('M12 13.2L15.35 14.95', width, turn(30 * wave(t, 0.18, 0.88), 12, 13.2)),
        path('M12 13.2L12 8.85', width, turn(hand, 12, 13.2)),
      ]
    }
    case 'more': {
      // Three inward-pointing leaves. The fourth corner is HQ's round dot.
      const petal =
        'M10.35 9.35Q10.35 10.35 9.35 10.35L6.8 10.35C4.15 10.35 2.7 8.7 2.7 6.45C2.7 4.25 4.35 2.65 6.55 2.65C8.85 2.65 10.35 4.25 10.35 6.8Z'
      const twist = -12 * wave(t, 0, 0.32) + 360 * ease(t, 0.14, 0.87) + 8 * wave(t, 0.78, 0.99)
      return [0, 90, 180, 270].map((angle, i) => {
        const reach = 1.35 * wave(t, 0.05 + i * 0.045, 0.76 + i * 0.045)
        return path(
          i === 2 ? oval(6.5, 6.5, selected ? 3.95 : 3.45) : petal,
          selected || i === 2 ? 0 : 1.8,
          turn(twist + angle) + shift(-reach, -reach),
        )
      })
    }
    case 'board': {
      const frame =
        'M8.2 2.85H15.8Q21.6 2.85 21.6 8.65V15.35Q21.6 21.15 15.8 21.15H8.2Q2.4 21.15 2.4 15.35V8.65Q2.4 2.85 8.2 2.85Z'
      const cards = [4.5, 7.7, 2.25]
        .map((length, i) => {
          const u = t - i * 0.12
          const h = length * (1 - wave(u, 0.02, 0.52)) + 1.7 * wave(u, 0.44, 0.74)
          return pill(7.35 + 4.65 * i, 8.1 + h / 2, 1.2, h / 2)
        })
        .join('')
      return [path(frame + (selected ? cards : ''), selected ? 0 : width), path(selected ? '' : cards)]
    }
    case 'files': {
      const pocket =
        'M2 10.85Q2 8.65 4.15 8.65H8.6C11.05 8.65 10.9 10.85 13.15 10.85H19.75Q22 10.85 22 13.1V15.75Q22 20.8 16.95 20.8H7.05Q2 20.8 2 15.75Z'
      const lift = wave(t, 0.015, 0.94)
      const sheet = 'M4.9 5.35Q4.9 3.1 7.55 3.1H16.75Q19.35 3.1 19.35 5.6V7.15'
      return [
        path(sheet, width, shift(0, -3.4 * lift) + turn(-11 * lift, 12, 7)),
        path(
          pocket + (selected ? 'M6.1 13.15h3.75a1 1 0 0 1 0 2H6.1a1 1 0 0 1 0 -2Z' : ''),
          selected ? 0 : width,
        ),
        path(selected ? '' : 'M6.1 14.15H9.85', 1.9),
      ]
    }
    default:
      if (belongsTo(groups.Composer, place)) return drawComposer(place, selected, t)
      if (belongsTo(groups.Controls, place)) return drawControl(place, selected, t)
      if (belongsTo(groups.Preferences, place) || belongsTo(groups.OpenClaw, place))
        return drawPreferences(place, selected, t)
      return drawPlace(place, selected, t)
  }
}
