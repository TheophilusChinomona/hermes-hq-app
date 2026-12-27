import { useMemo } from 'react'
import { useMedia } from './components/ui'
import { pageTheme, type AppLook, type PageTheme } from './shared/pageTheme'
import { get, useHQ, type Preferences } from './store'

type Look = Omit<AppLook, 'dark'>
const inputs = (prefs: Preferences, engine: string | undefined, system: boolean): Look => ({
  appearance: prefs.appearance,
  look: prefs.interfaceStyle?.look,
  corners: prefs.interfaceStyle?.corners,
  claw: engine === 'openclaw',
  contrast: system || (prefs.appearance['hqn.theme.highContrast'] ?? prefs.chatStyle?.contrast) === true,
})

/** The app's look now, for the pages of tiles. */
export const usePageTheme = (): PageTheme => usePageThemes().now
/** The app's look now, and its light and dark sides. The sides stay as they are when the Mac goes dark. */
export function usePageThemes(): { now: PageTheme; sides: readonly [PageTheme, PageTheme] } {
  const system = useMedia('(prefers-color-scheme: dark)')
  const contrast = useMedia('(prefers-contrast: more)')
  const theme = useHQ((s) => s.prefs.theme)
  const appearance = useHQ((s) => s.prefs.appearance)
  const style = useHQ((s) => s.prefs.interfaceStyle)
  const chat = useHQ((s) => s.prefs.chatStyle)
  const engine = useHQ((s) => s.host?.engine)
  const sides = useMemo(
    () => bothSides(inputs(get().prefs, engine, contrast)),
    [contrast, appearance, style, chat, engine],
  )
  return { now: sides[(theme === 'system' ? system : theme === 'dark') ? 1 : 0], sides }
}
const bothSides = (look: Look): [PageTheme, PageTheme] => [
  pageTheme({ ...look, dark: false }),
  pageTheme({ ...look, dark: true }),
]

/** The light and dark sides of the app's theme. A desktop widget follows the Mac between them. */
export function widgetThemes(): [PageTheme, PageTheme] {
  const { prefs, host } = get()
  return bothSides(inputs(prefs, host?.engine, matchMedia('(prefers-contrast: more)').matches))
}
