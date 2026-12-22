// Say a stored schedule plainly. Match HermesKit's JobWords.describeCron, so
// the same job reads the same on iPhone, iPad and Mac.
const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const short = days.map((d) => d.slice(0, 3))
const whole = (s: string) => (/^\d{1,2}$/.test(s) ? Number(s) : undefined)
const list = (items: string[]) =>
  items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items.at(-1)
const clock = (hour: number, minute: number) =>
  (hour % 12 || 12) + ':' + String(minute).padStart(2, '0') + (hour < 12 ? ' AM' : ' PM')
function dayWords(field: string) {
  if (field === '*') return ''
  if (field === '1-5') return 'weekdays'
  if (/^(0,6|6,0|6,7|7,6|6-7)$/.test(field)) return 'weekends'
  const range = /^([0-7])-([0-7])$/.exec(field)
  if (range) return short[Number(range[1]) % 7] + '–' + short[Number(range[2]) % 7]
  const values = field.split(',').map(whole)
  if (values.some((v) => v === undefined || v > 7)) return
  return values.length === 1 ? 'every ' + days[values[0]! % 7] : list(values.map((v) => short[v! % 7]))
}
// Undefined for an expression that cannot be said without losing part of it.
export function cronWords(expr: string) {
  const parts = expr.trim().split(/\s+/)
  if (parts.length !== 5) return
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts
  const on = dayWords(dayOfWeek)
  if (month !== '*' || on === undefined) return
  const date = dayOfMonth === '*' ? undefined : whole(dayOfMonth)
  if (dayOfMonth !== '*' && (!date || date > 31 || on)) return
  const when = date ? 'monthly on day ' + date : on || 'every day'
  const m = whole(minute)
  if (m !== undefined && m > 59) return
  const hours = hour.split(',').map(whole)
  if (hours.some((h) => h !== undefined && h > 23)) return
  if (m !== undefined && hours.every((h) => h !== undefined))
    return when[0].toUpperCase() + when.slice(1) + ' at ' + list(hours.map((h) => clock(h!, m)))
  const range = /^(\d{1,2})-(\d{1,2})$/.exec(hour)
  const everyHours = /^\*\/(\d+)$/.exec(hour)
  const everyMinutes = /^\*\/(\d+)$/.exec(minute)
  if (range && (Number(range[1]) > 23 || Number(range[2]) > 23)) return
  if (hour !== '*' && !range && !everyHours) return
  const span = range ? ', ' + clock(Number(range[1]), 0) + '–' + clock(Number(range[2]), 59) : ''
  const suffix = when === 'every day' ? '' : ' (' + when + ')'
  if (everyHours) {
    if (m === undefined) return
    return 'Every ' + everyHours[1] + ' hours at :' + String(m).padStart(2, '0') + suffix
  }
  if (everyMinutes) return 'Every ' + everyMinutes[1] + ' minutes' + span + suffix
  if (minute === '*') return 'Every minute' + span + suffix
  if (m === undefined) return
  return (m === 0 ? 'Every hour, on the hour' : 'Every hour at :' + String(m).padStart(2, '0')) + span + suffix
}
export function everyWords(ms: number) {
  for (const [unit, size] of [
    ['day', 86400000],
    ['hour', 3600000],
    ['minute', 60000],
    ['second', 1000],
  ] as const) {
    if (ms > 0 && ms % size === 0) return ms === size ? 'Every ' + unit : 'Every ' + ms / size + ' ' + unit + 's'
  }
}
