import type { ClawScene } from '../../src/shared/clawTools'
import type { ClawWord } from '../../src/shared/clawWords'
import { record } from '../../src/shared/identity'
import { at, text, type Data } from './fields'
import { cleanWords } from './page'

const names = [
  ['light', 'Light'],
  ['deep', 'Deep'],
  ['rem', 'REM'],
] as const
const clock = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
  const moment = new Date(value > 1e10 ? value : value * 1000)
  return Number.isFinite(moment.getTime()) ? moment.toLocaleTimeString(undefined, { timeStyle: 'short' }) : ''
}
// What the night scene shows. `d` is this agent’s dreaming status, absent when the gateway sent none.
export function dreamScene(d: Data | undefined, enabled: boolean, engine: string): ClawScene {
  const off = engine.toLowerCase() === 'none'
  const active = enabled && !off
  const phases = names.flatMap(([id, title]) => {
    const raw = at(d, 'phases', id)
    return raw && typeof raw === 'object'
      ? [{ id, title, ...record(raw) } as Data & { id: string; title: string }]
      : []
  })
  const next = phases
    .map((phase) => phase.nextRunAtMs)
    .filter((value): value is number => typeof value === 'number' && value > 0)
    .sort((a, b) => a - b)[0]
  const managed = phases.some((phase) => phase.managedCronPresent === true)
  const line: ClawWord[] = off
    ? [['Memory engine is off']]
    : !d
      ? [[enabled ? 'Waiting for the first sweep' : 'Turn dreaming on to tidy memory overnight']]
      : [['%@ promoted', text(d.promotedToday) || '0']]
  if (d && !off && d.enabled === true) {
    const time = clock(next)
    line.push(time ? ['next sweep %@', time] : [managed ? 'sweep scheduled' : 'no sweep scheduled'])
    line.push(text(d.timezone) || ['Gateway local timezone'])
  }
  return {
    active,
    line: cleanWords(line),
    phases: phases.map((phase) => {
      const on = active && (phase.enabled ?? d?.enabled) === true
      const scheduled = phase.managedCronPresent === true
      const time = clock(phase.nextRunAtMs)
      return {
        id: phase.id,
        title: phase.title,
        on,
        scheduled,
        value: !on ? ['off'] : time || [scheduled ? 'scheduled' : 'not scheduled'],
      }
    }),
  }
}
