import catalog from './chinese.json' with { type: 'json' }

export type InterfaceLanguage = 'en' | 'zh-Hans' | 'zh-Hant'

// Use the first supported system language. Explicit script beats region, e.g. zh-Hans-HK.
export function interfaceLanguage(languages: readonly string[]): InterfaceLanguage {
  for (const tag of languages) {
    try {
      const locale = new Intl.Locale(tag.replaceAll('_', '-'))
      if (locale.language === 'en') return 'en'
      if (locale.language === 'zh')
        return locale.maximize().script === 'Hant' ? 'zh-Hant' : 'zh-Hans'
    } catch {
      // Ignore malformed entries and try the next preference.
    }
  }
  return 'en'
}

export const language = interfaceLanguage(typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language])
const translations = new Map<string, string[]>(Object.entries(catalog))

// Only pass app-owned labels here. Conversation text, account names and wire values
// must stay verbatim even when they happen to match a label in the catalog.
export function uiText(key: string, locale = language): string {
  if (locale === 'en') return key
  const pair = translations.get(key)
  return pair?.[locale === 'zh-Hant' ? 1 : 0] ?? key
}

export function labelMatches(label: string, query: string) {
  const term = query.trim().toLowerCase()
  return label.toLowerCase().includes(term) || uiText(label).toLowerCase().includes(term)
}
