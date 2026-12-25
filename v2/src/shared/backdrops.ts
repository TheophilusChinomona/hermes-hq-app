// The wallpapers that come with HQ, with the iPhone app's names, groups and saved ids. Pictures are exported from
// its own drawings (scripts/export-wallpapers.swift). Solids, Theme Tint, Theme Glow and Custom are drawn here.
export const backdropGroups = [
  [
    'classic',
    'Classic',
    [
      ['aurora', 'Aurora'],
      ['sunset', 'Sunset'],
      ['ocean', 'Ocean'],
      ['meadow', 'Meadow'],
      ['blossom', 'Blossom'],
      ['dunes', 'Dunes'],
      ['nebula', 'Nebula'],
      ['paper', 'Paper'],
      ['contours', 'Contours'],
      ['glow', 'Theme Glow'],
    ],
  ],
  [
    'solids',
    'Solids',
    [
      ['solidStone', 'Stone'],
      ['solidGraphite', 'Graphite'],
      ['solidSlate', 'Slate'],
      ['solidCobalt', 'Cobalt'],
      ['solidSpruce', 'Spruce'],
      ['solidSage', 'Sage'],
      ['solidSand', 'Sand'],
      ['solidTerracotta', 'Terracotta'],
      ['solidRosewood', 'Rosewood'],
      ['solidPlum', 'Plum'],
      ['solidTint', 'Theme Tint'],
    ],
  ],
  [
    'photographic',
    'Photographic',
    [
      ['photoLake', 'Alpine Lake'],
      ['photoOcean', 'Golden Sea'],
      ['photoClouds', 'Cloud Deck'],
      ['photoDunes', 'Sand Ridges'],
      ['photoCanyon', 'Red Canyon'],
      ['photoForest', 'Fog Valley'],
      ['photoAurora', 'Polar Light'],
      ['photoAlpenglow', 'Alpenglow'],
    ],
  ],
  [
    'illustrated',
    'Illustrated',
    [
      ['posterLake', 'Emerald Lake'],
      ['posterOcean', 'Cumulus Coast'],
      ['posterClouds', 'Summit at Dusk'],
      ['posterMesa', 'Mesa'],
      ['northernLights', 'Northern Lights'],
      ['snowyVillage', 'Snowy Village'],
      ['cityDusk', 'City at Dusk'],
      ['rollingHills', 'Rolling Hills'],
    ],
  ],
  [
    'painted',
    'Painted',
    [
      ['paintLake', 'Still Water'],
      ['paintOcean', 'Evening Sea'],
      ['paintClouds', 'Billows'],
      ['paintHills', 'Green Valley'],
      ['paintForest', 'Birch Wood'],
      ['paintDesert', 'Painted Desert'],
      ['paintPeaks', 'Golden Peaks'],
      ['paintHarbor', 'Harbor'],
    ],
  ],
  [
    'doodles',
    'Doodles',
    [
      ['doodleForest', 'Forest'],
      ['doodlePeaks', 'Peaks'],
      ['doodleGaming', 'Gaming'],
      ['doodleSports', 'Sports'],
      ['doodleRose', 'Rose'],
      ['doodleLilac', 'Lilac'],
      ['doodleTravel', 'Travel'],
      ['doodleCafe', 'Café'],
    ],
  ],
] as const
export type BackdropGroup = (typeof backdropGroups)[number][0]
export type Backdrop = (typeof backdropGroups)[number][2][number][0]
const names = new Map<string, { label: string; group: BackdropGroup }>(
  backdropGroups.flatMap(([group, , rows]) => rows.map(([id, label]) => [id, { label, group }] as const)),
)
export const isBackdrop = (id: unknown): id is Backdrop => typeof id === 'string' && names.has(id)
export const backdropLabel = (id: Backdrop) => names.get(id)!.label
export const backdropGroup = (id?: string): BackdropGroup | undefined => names.get(id ?? '')?.group
export const isColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

/** Light, then dark. */
const solids: Partial<Record<Backdrop, [string, string]>> = {
  solidStone: ['#dcd6cb', '#312f2b'],
  solidGraphite: ['#bdc2ca', '#23272f'],
  solidSlate: ['#aec1d2', '#223447'],
  solidCobalt: ['#8ab0ea', '#1b3669'],
  solidSpruce: ['#8cc2bc', '#143f40'],
  solidSage: ['#a5c59f', '#203e2c'],
  solidSand: ['#e3c692', '#47361e'],
  solidTerracotta: ['#dc9c84', '#502920'],
  solidRosewood: ['#e0aeba', '#4a2434'],
  solidPlum: ['#bfaede', '#322450'],
}
// A painted wall: lit at the top, the color itself, a little darker at its foot.
const matte = (base: string, dark: boolean) =>
  `linear-gradient(color-mix(in srgb, ${base}, #fff ${dark ? 8 : 24}%), ${base} 45%, color-mix(in srgb, ${base}, ${dark ? '#000 22%' : '#12161e 8%'}))`
/** Any color, made light or dark enough to read on, and never loud. */
const adapted = (color: string, dark: boolean) =>
  `oklch(from ${color} ${dark ? 'calc(0.16 + 0.22 * pow(l, 0.45))' : 'calc(0.72 + 0.16 * l)'} min(c, 0.092) h)`
const blob = (at: string, size: number, color: string, alpha: number) =>
  `radial-gradient(circle ${size}vmin at ${at}, color-mix(in srgb, ${color} ${alpha}%, transparent), transparent)`
function glow(dark: boolean) {
  const partner = 'hsl(from var(--accent) calc(h + 48) s l)'
  const [a, b] = ['22% 38%', '82% 58%']
  return [
    blob(b, 48, partner, dark ? 60 : 46),
    blob(b, 112, partner, dark ? 30 : 20),
    blob(a, 55, 'var(--accent)', dark ? 72 : 55),
    blob(a, 130, 'var(--accent)', dark ? 40 : 26),
    dark ? 'linear-gradient(#1c1d22, #0e0e12)' : 'linear-gradient(#f2f1ec, #e7e4da)',
  ].join(', ')
}
/** What HQ draws by itself. Nothing for a picture. */
export function drawnBackdrop(choice: { preset?: Backdrop; color?: string }, dark: boolean) {
  if (isColor(choice.color)) return matte(adapted(choice.color, dark), dark)
  if (choice.preset === 'glow') return glow(dark)
  if (choice.preset === 'solidTint')
    return matte(`oklch(from var(--accent) ${dark ? 0.33 : 0.78} min(c, 0.085) h)`, dark)
  const pair = choice.preset && solids[choice.preset]
  return pair && matte(pair[dark ? 1 : 0], dark)
}
/** Blur only changes a picture. */
export const canBlur = (preset?: Backdrop) =>
  !!preset && preset !== 'glow' && backdropGroup(preset) !== 'solids'
