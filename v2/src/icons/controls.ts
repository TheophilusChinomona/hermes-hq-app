import type { groups } from './catalog'
import { box, frame, ink, oval, pill, scale, shift, turn, wave } from './geometry'

export function drawControl(id: keyof typeof groups.Controls, selected: boolean, t: number) {
  const { line, solid, fill, dot, beat, tilt, spin } = ink(selected, t)
  const lift = wave(t, 0.045, 0.91)
  switch (id) {
    case 'search': {
      const move = shift(-1.55 * lift, -1.55 * lift)
      return [
        line(oval(10.45, 10.45, 7.75), move),
        line('M16.45 16.45l5.1 5.1', move),
        line('M6.95 10.25q.1-3.1 3.3-3.55', move + turn(spin(), 10.45, 10.45)),
      ]
    }
    case 'pin': {
      const move = turn(36 - 36 * lift, 12, 12) + shift(0, -2.4 * lift)
      return [
        solid(
          'M7.5 4q0-1.2 1.35-1.2h6.3q1.35 0 1.35 1.2l-.85 5.4L19 13q.95 1.2-.7 1.2H5.7Q4 14.2 5 13l3.35-3.6Z',
          move,
        ),
        line('M12 14.35v7.05', move),
      ]
    }
    case 'add':
      return [line('M3.7 12h16.6M12 3.7v16.6', turn(spin() / 4) + scale(1 - 0.18 * lift))]
    case 'send':
      return [line('M4.7 11.55L12 4.1l7.3 7.45M12 4.1v16.2', shift(0, -4 * lift + 1.4 * beat(0, 0.31)))]
    case 'mic':
      return [
        solid(
          box(8.55, 2, 6.9, 12.45, 3.45),
          scale(1, 12, 14, 1 - 0.28 * beat(0, 0.42) - 0.44 * beat(0.4, 0.37)),
        ),
        line('M5 11q0 6.85 7 6.85T19 11M12 18v3.8'),
      ]
    case 'audio':
      return [1.1, 4.4, 7.8, 3.2, 1].map((h, i) =>
        fill(
          pill(2.8 + 4.6 * i, 12, selected ? 1.58 : 1.23, h + (i === 2 ? -5.6 : 3.7) * beat(i * 0.105, 0.48)),
        ),
      )
    case 'stop':
      return [solid(box(4, 4, 16, 16, 5.1), turn(spin() / 4) + scale(1 - 0.34 * lift))]
    case 'check':
      return [
        line(
          'M3.35 12.55l5.15 5.1L20.6 5.45',
          scale(1 - 0.42 * beat(0, 0.32), 8.5, 17.65, 1 - 0.73 * beat(0, 0.39)) + tilt(-8, 8.5, 17.65),
        ),
      ]
    case 'close':
      return [line('M5.75 5.75l12.5 12.5m0-12.5-12.5 12.5', turn(-spin() / 4))]
    case 'attach':
      return [
        line(
          'M19.45 10.35l-8.55 8.6a5.15 5.15 0 1 1-7.3-7.25l8.55-8.55a3.55 3.55 0 0 1 5.05 5l-8.5 8.6a1.9 1.9 0 0 1-2.7-2.7l7.15-7.1',
          tilt(24),
        ),
      ]
    case 'edit':
      return [
        line('M11 4H7.35Q2.6 4 2.6 8.75v7.8q0 4.75 4.75 4.75h8q4.75 0 4.75-4.75V13'),
        solid(
          'M9 15l.8-3.8 8.3-8.25q1.6-1.6 3 .05t-.15 3.1l-8.2 8.1Z',
          shift(3 * lift, -1.6 * beat(0.2, 0.36)),
        ),
      ]
    case 'copy':
      return [
        line('M3.1 14.9V6.8Q3.1 2.6 7.3 2.6h7.8'),
        solid(box(7.25, 7.1, 14.25, 14.35, 4.25), shift(-3.7 * lift, -3.8 * lift)),
      ]
    case 'share':
      return [
        line('M6.4 10.7H5q-2 0-2 2v4.15Q3 21.5 7.65 21.5h8.7q4.65 0 4.65-4.65V12.7q0-2-2-2h-1.4'),
        line('M12 14.35V2.65L7.85 6.8M12 2.65l4.15 4.15', shift(0, -2.9 * lift)),
      ]
    case 'trash':
      return [
        line('M5.2 9.3l1 8.55q.4 3.55 4.15 3.55h3.3q3.75 0 4.15-3.55l1-8.55'),
        line('M3.25 6h17.5M9 5.7q0-3.4 3-3.4t3 3.4', turn(21 * lift, 20, 6)),
        ...[10, 14].map((x, i) => line(`M${x} 10.8v5.6`, shift(0, -2.45 * beat(0.23 + i * 0.14)))),
      ]
    case 'sidebar':
    case 'inspector': {
      const x = id === 'sidebar' ? 7.1 : 16.9
      return [
        line(frame),
        fill(pill(x, 12, selected ? 1.82 : 1.18, 3.65), shift((12 - x) * lift, 0)),
        dot(id === 'sidebar' ? 12 + 4.9 * lift : 7.4, 8.4, 1.12),
      ]
    }
  }
}
