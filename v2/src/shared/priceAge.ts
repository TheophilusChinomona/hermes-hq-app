const day = 86_400_000
const formats = new Map<string, Intl.DateTimeFormat>()
/** The day a price was given, once it is more than a day old. A new price says nothing. */
export function priceDate(time: number | undefined, now: number, language = '', timeZone = '') {
  if (!time || !Number.isFinite(time) || now - time <= day) return
  const id = language + '|' + timeZone
  let format = formats.get(id)
  if (!format)
    formats.set(
      id,
      (format = new Intl.DateTimeFormat(language || undefined, {
        dateStyle: 'medium',
        timeZone: timeZone || undefined,
      })),
    )
  return format.format(time)
}
