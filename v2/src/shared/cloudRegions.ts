// The places behind Nous Portal's region codes, and the one nearest this Mac. The same table and order as the
// iPhone app, so both offer the same region first. The time zone is enough: no location is asked for.
const names: Record<string, string> = {
  iad: 'Virginia, US',
  sjc: 'California, US',
  ord: 'Chicago, US',
  dfw: 'Dallas, US',
  lhr: 'London',
  ams: 'Amsterdam',
  fra: 'Frankfurt',
  cdg: 'Paris',
  nrt: 'Tokyo',
  sin: 'Singapore',
  syd: 'Sydney',
  gru: 'São Paulo',
  yyz: 'Toronto',
}
/** "Virginia, US". A code HQ doesn't know shows as it is, in capitals. */
export function regionName(code: string) {
  const key = code.toLowerCase()
  return Object.hasOwn(names, key) ? names[key] : code.toUpperCase()
}
const southAmerica = [
  'America/Sao_Paulo',
  'America/Argentina',
  'America/Buenos_Aires',
  'America/Montevideo',
  'America/Santiago',
  'America/Lima',
  'America/Bogota',
  'America/Caracas',
  'America/La_Paz',
  'America/Asuncion',
  'America/Guayaquil',
  'America/Fortaleza',
  'America/Recife',
  'America/Bahia',
  'America/Belem',
  'America/Manaus',
  'America/Cuiaba',
  'America/Campo_Grande',
]
/** Hours from GMT without daylight saving. */
function standardHours(zone: string, now: Date) {
  const offset = (at: Date) => {
    const part =
      new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
        .formatToParts(at)
        .find((row) => row.type === 'timeZoneName')?.value ?? ''
    const [, sign, hours, minutes] = part.match(/([+-])(\d{2}):?(\d{2})?/) ?? []
    return hours ? (sign === '-' ? -1 : 1) * (Number(hours) + Number(minutes ?? 0) / 60) : 0
  }
  const year = now.getUTCFullYear()
  return Math.min(offset(new Date(Date.UTC(year, 0, 1))), offset(new Date(Date.UTC(year, 6, 1))))
}
function preferred(zone: string, now: Date) {
  const starts = (...places: string[]) => places.some((place) => zone.startsWith(place))
  if (starts(...southAmerica)) return ['gru', 'iad']
  if (starts('America/', 'US/', 'Canada/') || zone === 'Pacific/Honolulu')
    return standardHours(zone, now) <= -7 ? ['sjc', 'iad'] : ['iad', 'sjc']
  if (starts('Australia/', 'Pacific/')) return ['syd', 'nrt']
  if (starts('Asia/', 'Indian/'))
    return standardHours(zone, now) >= 5 ? ['nrt', 'sin', 'syd', 'lhr'] : ['lhr', 'fra', 'ams']
  if (starts('Europe/', 'Africa/', 'Atlantic/')) return ['lhr', 'ams', 'fra', 'cdg', 'iad']
  return ['iad']
}
/** The offered region nearest this time zone, when one is known. */
export function closestRegion(
  choices: readonly string[],
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  now = new Date(),
) {
  try {
    return preferred(zone, now).find((code) => choices.includes(code))
  } catch {
    return
  }
}
