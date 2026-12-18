import type { groups } from './catalog'
import { box, flare, frame, ink, oval, pill, scale, shift, turn, wave } from './geometry'

type Place = keyof typeof groups.Preferences | keyof typeof groups.OpenClaw
export function drawPreferences(id: Place, selected: boolean, t: number) {
  const { line, fill, solid, dot, beat, spin, tilt, breathe } = ink(selected, t)
  const lift = wave(t, 0.035, 0.93)
  switch (id) {
    case 'settings': {
      const rim =
        'M9.5 3.8Q10 1.6 12 1.6t2.5 2.2l2.55 1.45q2.35-.6 3.4 1.2t-.45 3.45v4.2q1.5 1.65.45 3.45t-3.4 1.2l-2.55 1.45q-.5 2.2-2.5 2.2t-2.5-2.2l-2.55-1.45q-2.35.6-3.4-1.2T4 14.1V9.9Q2.5 8.25 3.55 6.45t3.4-1.2Z'
      return [solid(rim + oval(12, 12, 3.5), turn(spin() / 3))]
    }
    case 'appearance':
      return [
        line(
          'M12.2 21.55C5.7 21.55 2 17.9 2 12.1 2 6.35 6.1 2.5 12 2.5 18.5 2.5 22 6.8 22 11c0 3.4-2.6 4.4-5.3 4.4h-1.45c-1.95 0-2.3 1.6-1.35 2.95q2 3.2-1.7 3.2Z',
        ),
        ...[
          [6.5, 12.45],
          [9.4, 7.65],
          [15.4, 7.65],
        ].map(([x, y], i) => dot(x, y, selected ? 1.94 : 1.55, breathe(x, y, i))),
      ]
    case 'notifications':
      return [
        solid(
          'M4 17.5q-2.1 0-.8-2l1.6-2.35q.85-1.3.85-4.05Q5.65 2.3 12 2.3t6.35 6.8q0 2.75.85 4.05l1.6 2.35q1.3 2-.8 2Z',
          turn(18 * Math.sin(7 * Math.PI * t) * lift, 12, 4),
        ),
        line('M9.85 20.65q2.15 1.9 4.3 0', shift(-2.2 * Math.sin(7 * Math.PI * t) * lift, 0)),
      ]
    case 'access':
      return [
        line('M19.3 9V6.75Q19.3 2 14.5 2h-6Q4 2 4 6.75v10.5Q4 22 8.5 22H12'),
        line('M10 5.45h3.4'),
        solid(oval(17.65, 15.8, 3.7), breathe(17.65, 15.8)),
        line('M17.65 19.5v2.55'),
      ]
    case 'billing':
      return [
        line(box(2, 4.5, 20, 15, 4.25)),
        line('M2.7 9h18.6', shift(0, 2 * lift)),
        line('M6.3 15h4.1', scale(1 + beat(), 6.3, 15, 1)),
        dot(17.4, 15, 1.26),
      ]
    case 'voice':
      return [
        solid(
          'M4.4 3.35q2.9-1.8 4.1.55l1.7 3.7q.55 1.4-1.65 3.1 1.4 3.45 4.8 4.9 1.75-2.45 3.25-1.7l3.65 1.75q2.3 1.2.4 4.15c-4.2 6.3-23.1-12.3-16.25-16.45Z',
        ),
        ...[0, 1].map((i) =>
          line(
            i ? 'M14.7 2.25Q20.95 3.2 21.7 9.4' : 'M14.45 6.7q2.4.55 2.9 3',
            scale(1 - 0.56 * beat(i * 0.22), 14.4, 9.7),
          ),
        ),
      ]
    case 'chat':
      return [
        line('M12 3Q2.25 3 2.25 10.8q0 4.7 4.5 6.6l-.55 4 5.4-2.45Q21.8 19 21.8 10.85T12 3Z'),
        line('M7.45 9.2h9.1', scale(1 - 0.8 * beat(), 7.45, 9, 1)),
        line('M7.45 13.35h5.75', scale(1 - 0.8 * beat(0.25), 7.45, 13, 1)),
      ]
    case 'sounds':
      return [
        solid('M3 8.5h2.1l4.9-4Q12 3 12 5.55v12.9q0 2.55-2 1.05l-4.9-4H3q-1 0-1-1V9.5q0-1 1-1Z'),
        ...[0, 1].map((i) =>
          line(
            i ? 'M19 5.1q6.05 6.9 0 13.8' : 'M15.8 9q2.7 3 0 6',
            scale(1, 18, 12, 1 - 0.68 * beat(i * 0.23)),
          ),
        ),
      ]
    case 'keys':
      return [
        line(frame),
        ...[0, 1, 2].map((i) => dot(6.8 + 5.2 * i, 9.15, 1.38, shift(0, 2.35 * beat(i * 0.18, 0.36)))),
        line('M7.1 15.05h9.8', shift(0, 1.92 * beat(0.53, 0.39))),
      ]
    case 'workspace': {
      const knobs = [
        [5.7, 16.95 - 5 * beat()],
        [12, 10.65 + 5 * beat(0.14)],
        [18.3, 6.6 + 5 * beat(0.28)],
      ]
      return [
        line(knobs.map(([x, y]) => `M${x} 3V${y - 2.45}M${x} ${y + 2.45}V21`).join('')),
        ...knobs.map(([x, y]) => solid(oval(x, y, 2.45))),
      ]
    }
    case 'safety':
      return [
        line('M12 2.2q4.05 2.65 8.5 3.2Q21.6 17.1 12 22 2.4 17.1 3.5 5.4 7.95 4.85 12 2.2Z'),
        line('M8.05 11.55l2.8 2.8 5.25-5.6', scale(1 - 0.83 * beat(), 12, 12, 1 - 0.15 * lift)),
      ]
    case 'browser':
      return [
        line(oval(12, 12, 9.8)),
        line(oval(12, 12, 4.05, 9.8), scale(1 + 0.89 * lift, 12, 12, 1)),
        line('M2.4 12h19.2'),
      ]
    case 'advanced': {
      const top = 14.25 - 6.6 * lift
      const bottom = 9.1 + 6.6 * lift
      return [
        line(`M3 7H${top - 3.1}m6.2 0H21M3 17H${bottom - 3.1}m6.2 0H21`),
        solid(oval(top, 7, 3.1)),
        solid(oval(bottom, 17, 3.1)),
      ]
    }
    case 'vault':
      return [
        line(box(2.6, 2.6, 18.8, 18.8, 5.7)),
        line(oval(12, 12, 4.9)),
        line('M12 7.3V11m0 2v3.7M7.3 12h9.4', turn(spin() * 0.75)),
        dot(12, 12, 1.6),
      ]
    case 'shopping':
      return [
        line('M3.45 8.8q.15-1 1.15-1h14.8q1 0 1.15 1l.95 7.7q.55 5.1-4.9 5.1H7.4q-5.45 0-4.9-5.1Z'),
        line('M8.2 10V6.2Q8.2 2 12 2t3.8 4.2V10', scale(1, 12, 9, 1 - 0.56 * lift)),
        line('M8.35 14.7q3.65 4.3 7.3 0', scale(1, 12, 15, 1 - 0.78 * beat(0.34))),
      ]
    case 'backup':
      return [
        line('M3.8 8.4A9.15 9.15 0 1 1 3.45 16M3.15 3.3v5.8h5.8', turn(-spin())),
        line('M12 7.6v4.65l3.25 1.95'),
      ]
    case 'about':
      return [
        line(oval(12, 12, 9.7)),
        line('M10.5 11h1.8v5.95H14', scale(1, 12, 17, 1 - 0.72 * beat())),
        dot(12, 7.1, 1.44, shift(0, 3.9 * beat())),
      ]
    case 'questions':
      return [
        line('M7 8.2Q7 3 12.05 3T17 7.55q0 2.45-3 4.3Q12 13 12 15', tilt(-20, 12, 15)),
        dot(12, 20.1, 1.68, breathe(12, 20, 2)),
      ]
    case 'pulse':
      return [
        line(`M1.9 12h4.2l3.2 ${-8 + 5 * lift}L14.15 ${20.2 - 6 * beat(0.22)} 17.65 12h4.5`),
        dot(9.3, 4 + 5 * lift, 1.6),
      ]
    case 'meetings':
      return [
        line(box(2.25, 4.8, 19.5, 16.5, 4.75)),
        line('M7.3 2.4v4.9M16.7 2.4v4.9'),
        ...[0, 1].map((i) =>
          fill(pill(9.45 + 5.1 * i, 14, 1.2, 1.47), scale(1, 12, 14, 1 - 0.76 * beat(i * 0.14, 0.34))),
        ),
      ]
    case 'ask':
      return [
        line('M3.3 13.65Q.1 4 11.8 3q10-.35 10 7.9 0 7.5-10.1 7.5l-5.35 3 .3-4.1'),
        fill(flare(12.3, 10.7, 5.7), turn(spin() / 4, 12.3, 10.7)),
      ]
    case 'dreams':
      return [
        solid(
          'M13.3 2.65C5.3 2.15.35 10.9 4.9 17.35c4.8 6.85 14.4 4.35 16.05-3.1C13.4 17.6 7.8 8.5 13.3 2.65Z',
          tilt(-16),
        ),
        fill(flare(18.2, 6.55, 4.9), turn(spin() / 4, 18.2, 6.55) + scale(1 - 0.48 * beat(), 18.2, 6.55)),
      ]
    case 'importMemory':
      return [
        line('M3 3.65Q8 2.35 12 6q4-3.65 9-2.35v12.8M3 3.65v14.1q3.25-.85 6.1.4M12 6v3.25'),
        line('M14.2 12.4v9m-3.7-3.65 3.7 3.65 3.7-3.65', shift(0, -2.85 * lift)),
      ]
    case 'systems':
      return [
        line(box(5, 5, 14, 14, 3.8)),
        ...[0, 90, 180, 270].map((a) => line('M9.25 2.05v2.7m5.5-2.7v2.7', turn(a))),
        solid(box(9, 9, 6, 6, 1.6), turn(spin() / 4)),
      ]
    case 'portals':
      return [
        line(oval(8, 12, 5.7, 9.45), scale(1 - 0.68 * lift, 8, 12, 1)),
        line('M15.65 3Q21.7 3 21.7 12t-6.05 9', shift(-2.35 * lift, 0)),
        dot(8, 12, 1.93, shift(8.6 * lift, 0)),
      ]
    case 'live':
      return [
        dot(12, 12, 2.45),
        ...[0, 180].flatMap((a) => [
          line('M16.4 8.35q3 3.65 0 7.3', turn(a) + scale(1 - 0.44 * beat())),
          line('M19.6 4.7q5.5 7.3 0 14.6', turn(a) + scale(1 - 0.23 * beat(0.24))),
        ]),
      ]
    case 'profile':
      return [
        solid(oval(12, 7.15, 4.55), shift(1.8 * lift, 0)),
        solid('M3.7 20.55q0-5.45 8.3-5.45t8.3 5.45Q12 22.7 3.7 20.55Z', scale(1 - 0.2 * lift, 12, 21, 1)),
      ]
    case 'approvals':
      return [
        line(oval(12, 12, 9.7)),
        line('M7.6 12.1l3.2 3.2 6-6.6', turn(-spin()) + scale(1 - 0.43 * lift)),
      ]
    case 'workshop':
      return [
        line('M3.3 19.1l11-11 2.1 2.1-11 11Z', tilt(-12, 4, 20)),
        fill(flare(17.4, 5.95, 5.2), breathe(17, 6)),
        fill(flare(6.45, 5.75, 3.8), breathe(6, 6, 1)),
        fill(flare(17.9, 17.55, 4.4), breathe(18, 18, 2)),
      ]
    case 'config':
      return [
        line(
          'M8 3.4q-3.4 0-3.4 3.5v2.3Q4.6 12 2 12q2.6 0 2.6 2.8v2.3q0 3.5 3.4 3.5M16 3.4q3.4 0 3.4 3.5v2.3Q19.4 12 22 12q-2.6 0-2.6 2.8v2.3q0 3.5-3.4 3.5',
        ),
        ...[10, 14].map((x, i) => dot(x, 12, 1.29, shift(0, -3.2 * beat(i * 0.25)))),
      ]
    case 'secrets':
      return [
        line(oval(7.65, 8.15, 5.55)),
        dot(6.25, 6.85, 1.26),
        line('M11.7 12.15l9.25 9.25m-3.2-3.2 2.95-2.95m-6.45-.55 2.2-2.2', tilt(18, 11.7, 12.15)),
      ]
    case 'labs':
      return [
        line('M8.25 2.8h7.5m-6 0v6.35l-6.2 9q-1.9 3.05 2.25 3.05h12.4q4.15 0 2.25-3.05l-6.2-9V2.8'),
        line('M7.3 14.4q2.2-1.55 4.7 0t4.7 0', tilt(15, 12, 14)),
        dot(11.3, 17.7, 1.14, shift(0, -7.6 * lift)),
      ]
    case 'debug':
      return [
        line(box(6.4, 5.6, 11.2, 15.85, 5.6)),
        line('M6.9 10.8h10.2M12 11v9.4M8 2.7l1.8 2.7M16 2.7l-1.8 2.7'),
        ...[0, 1, 2].map((i) =>
          line(`M3 ${9.4 + i * 4.6}h3.4m11.2 0H21`, turn(13 * beat(i * 0.145), 12, 9.4 + i * 4.6)),
        ),
      ]
  }
}
