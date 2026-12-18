import type { groups } from './catalog'
import { box, flare, frame, ink, oval, pill, scale, shift, turn, wave } from './geometry'

type Place =
  | Exclude<keyof typeof groups.Workspace, 'bots' | 'sessions' | 'jobs' | 'more' | 'board' | 'files'>
  | keyof typeof groups.Intelligence
  | keyof typeof groups.Connections

export function drawPlace(id: Place, selected: boolean, t: number) {
  const { line, fill, solid, dot, beat, spin, tilt, breathe } = ink(selected, t)
  const lift = wave(t, 0.04, 0.91)
  switch (id) {
    case 'tasks': {
      const tick = 'M3.4 6.6l1.85 1.9 3.85-4.2'
      return [
        line(tick, tilt(-16, 5, 7)),
        line('M13 6.65h7.7', scale(1 - 0.57 * beat(), 13, 7, 1)),
        solid(oval(5.85, 16.8, 2.9), breathe(5.85, 16.8, 2)),
        line('M13 16.8h7.7', scale(1 - 0.57 * beat(0.23), 13, 17, 1)),
      ]
    }
    case 'tiles':
      return [
        [2.6, 2.6, 7.5, 11.2],
        [13.9, 2.6, 7.5, 5.6],
        [13.9, 12, 7.5, 9.4],
        [2.6, 17.6, 7.5, 3.8],
      ].map(([x, y, w, h], i) =>
        solid(
          box(x, y, w, h, Math.min(2.7, h / 2)),
          scale(1 - 0.82 * beat(i * 0.145, 0.44), x + w / 2, y + h / 2, 1),
        ),
      )
    case 'projects':
      return [
        line('M3 11.7V7.5Q3 3 7.4 3h2.1c2.3 0 2.3 2.8 4.7 2.8h3Q21 5.8 21 9', tilt(-6, 3, 12)),
        solid(
          'M4.3 10.8h15q3.1 0 2.3 3.2l-.87 3.5Q19.9 21 16 21H7.4Q3.6 21 3 17.5L2.25 14q-.6-3.2 2.05-3.2Z',
          scale(1, 12, 21, 1 - 0.44 * lift),
        ),
      ]
    case 'inbox':
      return [
        line('M3.15 9.5l1.6-4Q5.7 3 8.8 3h6.4q3.1 0 4.05 2.5l1.6 4'),
        solid(
          'M2 14q0-1.5 1.55-1.5H7q1.2 0 1.7 1.3c1 3 5.6 3 6.6 0q.5-1.3 1.7-1.3h3.45Q22 12.5 22 14v2q0 5-5 5H7q-5 0-5-5Z',
        ),
        dot(12, 9, 1.95, shift(0, 3.3 * lift - 2 * beat(0, 0.32))),
      ]
    case 'favorites':
      return [
        solid(
          'M10.25 3.9Q12 .15 13.75 3.9l1.95 4 4.55.6q4.05.5 1 3.5l-3.35 3.1.76 4.4q.63 4.1-3.1 2L12 19.4l-3.56 2.1q-3.73 2.1-3.1-2l.76-4.4L2.75 12q-3.05-3 1-3.5l4.55-.6Z',
          turn(spin() / 5 - 14 * beat(0, 0.3), 12, 12.8) + scale(1 - 0.27 * lift, 12, 12.8),
        ),
      ]
    case 'terminal': {
      const key = beat(0, 0.38) + beat(0.4, 0.32)
      return [
        line(frame),
        line('M6.6 8.55l3.65 3.35-3.65 3.35', shift(1.7 * key, 0)),
        line('M13.6 15.35h3.95', shift(0, -2.1 * beat(0.27)) + scale(1 - 0.71 * key, 17.55, 15, 1)),
      ]
    }
    case 'artifacts':
      return [
        line('M2.4 14V8.3q0-5.7 5.7-5.7h6', tilt(-12, 8, 8)),
        line(box(6.15, 6.45, 15.6, 15, 4.8)),
        dot(11.1, 11.3, 1.43, shift(3 * lift, -0.6 * lift)),
        solid(
          'M7.15 18.9l3.05-3q1-1 2 .05l.8.8 3.5-3.45q1.2-1.25 2.4.15l2.6 3.2',
          scale(1, 14, 18, 1 - 0.37 * beat(0.3)),
        ),
      ]
    case 'review':
      return [
        line('M6.15 21.5L17.85 2.5'),
        line('M2.25 7h7.3M5.9 3.35v7.3', turn(spin() / 2, 5.9, 7)),
        line('M14.45 17.2h7.3', scale(1 - 0.78 * beat(0.27), 18, 17, 1)),
      ]
    case 'home':
      return [
        line('M2 10L9.2 3.8q2.8-2.45 5.6 0L22 10', shift(0, -1.7 * beat())),
        line('M4.1 12.7v3.8q0 4.6 4.6 4.6h6.6q4.6 0 4.6-4.6v-3.8'),
        ...[9.7, 14.3].map((x, i) =>
          fill(pill(x, 14, 1.14, 1.35), scale(1, x, 14, 1 - 0.8 * beat(i * 0.12, 0.37))),
        ),
      ]
    case 'activity':
      return [
        line('M12 9.6v3.6M4.85 15v-.4q0-1.4 1.6-1.4h11.1q1.6 0 1.6 1.4v.4'),
        ...[
          [12, 5.45],
          [4.85, 19.1],
          [19.15, 19.1],
        ].map(([x, y], i) => solid(oval(x, y, i ? 2.6 : 3.35), breathe(x, y, i))),
      ]
    case 'memory':
      return [
        line(
          'M12 3.95Q7.4.6 5.35 5.6Q.9 6.9 2.95 12Q.7 17.1 5.8 18.55Q8 23.5 12 20Q16 23.5 18.2 18.55Q23.3 17.1 21.05 12Q23.1 6.9 18.65 5.6Q16.6.6 12 3.95Z',
        ),
        line('M12 4v5m0 6v5'),
        line('M7 8q0 3 2.9 3', tilt(35, 9.9, 11)),
        line('M17 16q0-3-2.9-3', tilt(35, 14.1, 13)),
        dot(14.9, 8.2, 1.25, breathe(15, 8)),
        dot(9.1, 15.8, 1.25, breathe(9, 16, 2)),
      ]
    case 'skills':
      return [
        solid(flare(10.25, 13.65, 8.45), turn(spin() / 4, 10.25, 13.65)),
        fill(flare(18.6, 5.5, 4.5), scale(0.98 + 0.35 * beat(), 18.6, 5.5)),
        dot(19.6, 17.85, 1.55, breathe(19.6, 17.85, 2)),
      ]
    case 'usage':
      return [
        line('M2.45 21h19.1'),
        ...[6, 12.8, 9.1].map((h, i) => {
          const tall = h * (1 - 0.82 * beat(i * 0.15))
          return fill(pill(5.05 + i * 6.95, 16 - tall / 2, selected ? 2.45 : 1.72, tall / 2))
        }),
      ]
    case 'status':
      return [
        line('M4 18.8A10 10 0 1 1 20 18.8'),
        line('M7.25 9l-.7-.75M12 7V5.9M16.75 9l.7-.75'),
        line('M12 15l6.1-2.95', turn(-112 * beat(0, 0.73) + 24 * beat(0.53, 0.42), 12, 15)),
        dot(12, 15, 2.12),
        line('M9.1 21h5.8'),
      ]
    case 'spawn':
      return [
        line('M6.2 12.8L9.5 8m5 0 3.3 4.8M9.3 18h5.4'),
        ...[
          [12, 5.1],
          [18.65, 17.8],
          [5.35, 17.8],
        ].map(([x, y], i) => solid(oval(x, y, 3.05), breathe(x, y, i))),
      ]
    case 'constellation':
      return [
        line('M5.5 15.45l4.4-6.4 6.6 5.3L20.6 5.8'),
        fill(flare(4.6, 17.8, 4.6), turn(spin() / 4, 4.6, 17.8)),
        dot(10, 8, 2.25, breathe(10, 8)),
        solid(oval(16.5, 15.15, 2.45), breathe(16.5, 15.15, 1)),
        dot(20.7, 4.6, 1.8, breathe(20.7, 4.6, 2)),
      ]
    case 'profiles':
      return [
        line('M3.45 10.1V8Q3.45 3.3 8.4 3.3h7.2q4.95 0 4.95 4.7v2.1M2 10.7v2M22 10.7v2'),
        ...[9.45, 14.55].map((x) => fill(pill(x, 9.6, 1.14, 1.42), shift(1.55 * lift, 0))),
        solid('M4.6 20.8q0-5.1 7.4-5.1t7.4 5.1Z', scale(1, 12, 21, 1 + 0.28 * beat())),
      ]
    case 'messaging':
      return [
        line(
          'M21.3 10.2q0 6-5.3 7.75L11.3 21q-.95.65-.95-.6v-2Q2.7 18.35 2.7 10.2Q2.7 2.65 12 2.65t9.3 7.55Z',
        ),
        ...[8.1, 12, 15.9].map((x, i) => dot(x, 10.55, 1.22, shift(0, -2 * beat(i * 0.16, 0.41)))),
      ]
    case 'knowledge':
      return [
        line('M12 6Q7 2 2.4 4.3v14.2Q7 16.6 12 21q5-4.4 9.6-2.5V4.3Q17 2 12 6Zm0 0v15'),
        ...[6.95, 17.05].map((x, i) =>
          fill(pill(x, 10.9, 1.25, 1.32), scale(1, x, 11, 1 - 0.83 * beat(i * 0.16, 0.41))),
        ),
      ]
    case 'models':
      return [
        solid(
          'M3.3 6.3l7.15-3.75q1.55-.8 3.1 0l7.15 3.75q1.7.9 0 1.8l-7.15 3.75q-1.55.8-3.1 0L3.3 8.1q-1.7-.9 0-1.8Z',
          shift(0, -1.65 * lift),
        ),
        ...[12.5, 17.35].map((y, i) =>
          line(`M2.9 ${y}l7.55 3.95q1.55.8 3.1 0l7.55-3.95`, shift(0, i ? 1.8 * lift : 0)),
        ),
      ]
    case 'proactive':
      return [
        line('M2.15 17h19.7M6.8 21h10.4'),
        solid('M6 13.25a6 6 0 0 1 12 0Z', shift(0, 2 * beat())),
        ...[0, 51, -51].map((a, i) =>
          line('M12 1.7v2', turn(a, 12, 13.25) + shift(0, -1.4 * beat(i * 0.13))),
        ),
      ]
    case 'capabilities': {
      const top = 4.35 - 2.8 * beat()
      const side = 4.35 - 2.8 * beat(0.25)
      return [
        solid(
          `M3 9Q3 6 6 6h2.3c-.75-${top} 6.15-${top} 5.4 0H15q3 0 3 3v1.5c${side}-.75 ${side} 6.15 0 5.4V18q0 3-3 3H6q-3 0-3-3v-2.3c4.3.75 4.3-6.15 0-5.4Z`,
        ),
      ]
    }
    case 'gateway':
      return [
        line('M3.35 21V11Q3.35 2.55 12 2.55T20.65 11v10'),
        line('M8.1 21v-9.75q0-4.1 3.9-4.1t3.9 4.1V21', scale(1 - 0.67 * lift, 8, 12, 1)),
        dot(12.35, 14.4, 1.12, shift(-2.87 * lift, 0)),
      ]
    case 'cloud':
      return [
        line(
          'M6.6 18.15Q2 17.7 2 13.4q0-4 4-4.55Q7.3 3.7 12.15 3.7q5 0 6.25 5.25Q22 10.1 22 13.6q0 3.85-4.3 4.55',
        ),
        line('M9.2 14.6L12 11.8l2.8 2.8M12 12v9', shift(0, -3 * lift)),
      ]
    case 'hooks':
      return [
        line('M5 20v-5.25Q5 8 11.75 8H21m-4-4 4 4-4 4', shift(0, -1.6 * beat())),
        solid(oval(5, 19.4, 2.65), breathe(5, 19.4)),
        dot(11.3, 8, 1.8, shift(6.1 * lift, 0)),
      ]
    case 'importChats':
      return [
        line('M6.5 5.1Q2 6 2 11.6Q2 16 5 17.65l-.6 3.9 5.5-2.5q12.1.8 12.1-7.45 0-5.5-4.5-6.5'),
        line('M12 2.35v10.3M8.5 9.3l3.5 3.5 3.5-3.5', shift(0, 2.2 * lift)),
      ]
    case 'market':
      return [
        line('M4.15 13.8v3.1q0 4 4 4h7.7q4 0 4-4v-3.1'),
        solid(
          'M2.1 8.25l1.65-4q.5-1.25 2.25-1.25h12q1.75 0 2.25 1.25l1.65 4q-.25 5-5 2-5 3-9.8 0-4.75 3-5-2Z',
          scale(1, 12, 3, 1 - 0.45 * lift),
        ),
        line('M10 20.4v-4.5h4v4.5'),
      ]
    case 'connectors':
      return [
        line('M9.3 6.2l2.1-2.1a5.9 5.9 0 0 1 8.35 8.35l-2.1 2.1', shift(1.7 * lift, -1.7 * lift)),
        line('M14.7 17.8l-2.1 2.1a5.9 5.9 0 0 1-8.35-8.35l2.1-2.1', shift(-1.7 * lift, 1.7 * lift)),
        line('M8.8 15.2l6.4-6.4', turn(90 * lift)),
      ]
    case 'composio':
      return [
        line('M14.35 3.2H11q-8 0-8 8.8t8 8.8h3.35'),
        ...[7.6, 16.4].map((y, i) =>
          line(`M21 ${y}h-5q-4 0-4 ${i ? -4.4 : 4.4}`, shift(-2 * beat(i * 0.2), 0)),
        ),
        dot(11.9, 12, 2.1, breathe(12, 12)),
      ]
    case 'providers':
      return [
        line('M4.45 7.75l5.9-4.3q1.65-1.15 3.3 0l5.9 4.3v8.5l-5.9 4.3q-1.65 1.15-3.3 0l-5.9-4.3Z'),
        solid(oval(12, 12, 3.55), breathe(12, 12)),
        dot(19.7, 8.15, 1.92, shift(0, 7.4 * lift)),
      ]
    case 'plugins':
      return [
        line('M7.45 7.5V2.6m9.1 4.9V2.6', shift(0, -1.6 * lift)),
        solid('M4.3 8.4h15.4q.9 0 .8 1.5Q19.65 17 12 17T3.5 9.9q-.1-1.5.8-1.5Z', shift(0, 1.45 * lift)),
        line('M12 17v4.6'),
      ]
    case 'servers':
      return [3.05, 13.95].flatMap((y, i) => [
        line(box(2.4, y, 19.2, 7, 3.1)),
        dot(6.5, y + 3.5, 1.22, shift(7.4 * beat(i * 0.24), 0)),
        line(`M17 ${y + 3.5}h.55`),
      ])
    case 'channels':
      return [
        line('M4 8.65h16M4 15.35h16'),
        ...[8.65, 15.35].map((x, i) =>
          line(`M${x + 1.4} 3.5l-2.8 17`, shift(0, (i ? 1 : -1) * 2.3 * beat(i * 0.24))),
        ),
      ]
    case 'devices':
      return [
        line('M9 16.9H6q-4 0-4-4V7.3q0-4 4-4h10.9q4 0 4 3.4M5.55 20.6H9'),
        solid(box(12.7, 9.7, 9.3, 11.8, 2.75), tilt(12, 17.35, 15.6)),
        dot(7.25, 10.15, 1.5, breathe(7.25, 10.15)),
      ]
  }
}
