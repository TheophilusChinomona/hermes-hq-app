import type { groups } from './catalog'
import { box, ink, oval, pill, scale, shift, turn, wave } from './geometry'

export function drawComposer(id: keyof typeof groups.Composer, selected: boolean, t: number) {
  const { line, solid, fill, dot, beat, tilt, spin } = ink(selected, t)
  const lift = wave(t, 0.05, 0.9)
  switch (id) {
    case 'camera': {
      const shutter = 4.1 - 3.3 * beat(0.11, 0.43)
      const body =
        'M2 10.7Q2 6.2 6.35 6.2Q7.3 6.2 8 4.65Q8.65 3 10.35 3h3.3Q15.4 3 16 4.65Q16.7 6.2 17.65 6.2Q22 6.2 22 10.7v5.1q0 5.2-5.2 5.2H7.2Q2 21 2 15.8Z'
      return [solid(body + oval(12, 13, shutter) + oval(18.45, 9.65, 1.03))]
    }
    case 'photos':
      return Array.from({ length: 6 }, (_, i) =>
        solid(
          box(9.6, 2.15, 4.8, 6.9, 2.4),
          turn(i * 60 + spin() / 6) + shift(0, 2.35 * beat(i * 0.075, 0.47)),
        ),
      )
    case 'addFolder':
      return [
        line(
          'M10.35 20.2H7Q2.2 20.2 2.2 15.4V7.7Q2.2 3.1 6.8 3.1h1.7c2.75 0 2.85 3.2 5.25 3.2h3.4q4.55 0 4.55 4.55v.6',
        ),
        line('M13.85 17.45h8m-4-4v8', turn(spin() / 4, 17.85, 17.45)),
      ]
    case 'addLink':
      return [
        line('M13 7.35l1.55-1.55a4.5 4.5 0 1 1 6.36 6.36L19.3 13.8', shift(-1.9 * lift, 1.9 * lift)),
        line('M5.25 12l-1.2 1.2a4.5 4.5 0 0 0 6.36 6.36L12 18', shift(1.9 * lift, -1.9 * lift)),
        line('M8.85 15.1l6.1-6.1', scale(1 - 0.61 * lift)),
        line('M2.3 5.4h6.2m-3.1-3.1v6.2', turn(spin() / 4, 5.4, 5.4)),
      ]
    case 'memo':
      return [
        line(box(3.45, 2, 17.1, 20, 5.1)),
        ...[1, 3.35, 1].map((h, i) =>
          fill(
            pill(
              8.2 + i * 3.8,
              10.2,
              selected ? 1.34 : 1.04,
              h + (i === 1 ? -2.65 : 2.5) * beat(0.14 * i, 0.47),
            ),
          ),
        ),
        line('M9.7 17.65h4.6'),
      ]
    case 'apps':
      return [
        ...[
          [5.9, 5.9],
          [5.9, 18.1],
          [18.1, 18.1],
        ].map(([x, y], i) =>
          solid(box(x - 3.45, y - 3.45, 6.9, 6.9, 2.6), scale(1 - 0.48 * beat(i * 0.14), x, y)),
        ),
        line('M14.35 5.9h7.5m-3.75-3.75v7.5', turn(spin() / 4, 18.1, 5.9)),
      ]
    case 'commands':
      return [
        line('M16.25 2.65L7.75 21.35', tilt(-21)),
        line('M6.4 6.4L2 12l4.4 5.6', shift(-1.75 * lift, 0)),
        line('M17.6 6.4L22 12l-4.4 5.6', shift(1.75 * lift, 0)),
      ]
    case 'context':
      return [
        line('M11.9 2.2A9.8 9.8 0 1 0 21.8 12', turn(spin())),
        solid('M15.8 2.9Q19.6 4.35 21.15 8.25H15.8Z', turn(spin())),
        dot(9.9, 12.2, 1.43, shift(2 * lift, 0)),
        dot(14.4, 12.2, 1.43, shift(0, 3 * lift)),
      ]
    case 'prompts':
      return [
        line('M19.55 9v8.55Q19.55 21 16.1 21H7.75q-3.4 0-3.4-3.4V6.4Q4.35 3 7.75 3H11'),
        line('M8.55 11.3h2.4M8.55 15.9h6.6', scale(1 - 0.66 * lift, 8.55, 12, 1)),
        solid('M14.55 2.55h5v5l-2.5-1.45-2.5 1.45Z', scale(1, 17, 2.55, 1 + lift)),
      ]
    case 'history':
      return [
        line('M20.85 8.9Q19.25 2.7 11.45 2.7Q2.15 2.7 2.15 11q0 3.5 2.7 5.85L4 21.1l5.65-2.65'),
        line(oval(16.65, 16.35, 5.25)),
        line('M16.65 13.65v2.7l1.85.8', turn(-spin(), 16.65, 16.35)),
      ]
    case 'group':
      return [
        solid(oval(9.1, 7.05, 4.05), shift(0, -1.8 * beat())),
        solid('M2 20.4Q2 14 9.1 14t7.1 6.4Z'),
        line('M16.5 4.25q3 .1 3 3.2t-3 3.2', shift(0, -1.9 * beat(0.2))),
        line('M18 14.5q3.8 1.1 3.8 5.65'),
      ]
  }
}
