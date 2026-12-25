import { brightness, themesFor } from './macTheme'

type Theme = ReturnType<typeof themesFor>[number]
// What the iPhone app says under each theme's name.
const notes: Record<string, string> = {
  nous: 'Neutral grays with blue accents',
  portal: 'Hermes Desktop’s midnight navy and soft white with electric blue',
  paper: 'Warm ivory and ink, easy on the eyes',
  github: 'GitHub Light Default and Dark Default',
  catppuccin: 'Soothing pastels — Latte and Mocha',
  everforest: 'Warm, low-contrast forest greens',
  solarized: 'Fixed-contrast light and dark',
  'rose-pine': 'Muted pine, rosé and iris — Dawn and Main',
  'nous-alt': 'Glass neutrals, cream on mission-blue',
  codex: 'Clean white and deep graphite with crisp Codex blue',
  notion: 'Warm editorial ink in light and calm charcoal in dark',
  vercel: 'Pure white and true OLED black with electric blue',
  'night-owl': 'Light Owl paper by day, deep midnight navy by night',
  midnight: 'Deep blue-violet with cool accents',
  ember: 'Warm crimson and bronze — forge vibes',
  mono: 'Clean grayscale — minimal and focused',
  slate: 'Cool slate blue — focused developer theme',
  cyberpunk: 'Neon green on black — matrix terminal',
  lobster: 'Deep slate navy with crisp zinc text and coral red',
  'factory-dark': 'Soft white and charcoal with lavender accents',
  ios: 'Apple’s system colors, true black in dark, system blue',
  'oc-claw': 'Signature coral red and teal on charcoal or pale surfaces',
  'oc-knot': 'Crimson accents on true black or clean white',
  'oc-dash': 'Toasted caramel on deep cocoa or warm cream',
  'oc-absolutely': 'Terracotta clay on warm graphite or soft cream',
  'oc-tide': 'Steel cyan on cool slate or pale blue-gray',
  'oc-beacon': 'High-visibility amber on black or white',
  'oc-phosphor': 'Luminous green on green-tinted black or pale green',
  'oc-crt': 'White phosphor and amber on tube black',
  'oc-manuscript': 'Lapis blue and gold on aged paper',
  'oc-rose': 'Dried rose and gold on deep plum-gray or soft rose-tinted cream',
  'oc-miami': 'Hot magenta and cyan on violet-black or pale lavender',
}
export const themeNote = (id: string) => (Object.hasOwn(notes, id) ? notes[id] : '')
/** One palette, dark in both appearances. */
export const darkOnly = ({ native: { light, dark } }: Theme) =>
  light.page === dark.page && light.text === dark.text && brightness(light.page) < 0.18
/** The cards, as the iPhone app groups them. */
export function themeGroups(claw: boolean) {
  const themes = themesFor(claw)
  const own = themes.filter((row) => row.engine === 'openClaw')
  const shared = themes.filter((row) => row.engine !== 'openClaw')
  return [
    { title: 'OpenClaw themes', themes: own },
    { title: 'Light & Dark', themes: shared.filter((row) => !darkOnly(row)) },
    { title: 'Dark Only', themes: shared.filter(darkOnly) },
  ].filter((group) => group.themes.length)
}
