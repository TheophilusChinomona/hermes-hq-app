import { interfaceLanguage, uiText } from './localization'

const canonical = (id: string) => {
  try {
    return Intl.getCanonicalLocales(id.replaceAll('_', '-'))[0]
  } catch {
    return undefined
  }
}
/** The languages for this Mac's words: Automatic, the person's own, then the rest of what the speech models offer by
 * name. A language picked earlier stays listed. */
export function languageOptions(
  offered: string[],
  chosen: string,
  preferred: readonly string[],
  fallback: [string, string][],
  ui: string = interfaceLanguage(preferred),
): [string, string][] {
  const names = new Intl.DisplayNames([ui, 'en'], { type: 'language' })
  const name = (id: string) => names.of(id) ?? id
  const mine = [...new Set(preferred.slice(0, 4).flatMap((id) => canonical(id) ?? []))]
  const now = mine[0] && names.of(mine[0].split('-')[0])
  const rows: [string, string][] = [
    ['system', now ? uiText('Automatic (%@)').replace('%@', () => now) : uiText('Automatic')],
  ]
  const seen = new Set<string>()
  const add = (id: string, label: string) => {
    if (seen.has(id.toLowerCase())) return
    seen.add(id.toLowerCase())
    rows.push([id, label])
  }
  if (!offered.length) for (const [id, label] of fallback) add(id, label)
  else {
    for (const id of mine) add(id, name(id))
    for (const [id, label] of offered
      .flatMap((raw) => canonical(raw) ?? [])
      .map((id) => [id, name(id)] as const)
      .sort((a, b) => a[1].localeCompare(b[1], ui)))
      add(id, label)
  }
  if (chosen && chosen !== 'system') add(chosen, name(canonical(chosen) ?? chosen))
  return rows
}
