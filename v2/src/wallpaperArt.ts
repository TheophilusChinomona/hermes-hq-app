import type { Backdrop } from './shared/backdrops'

const read = (files: Record<string, unknown>) =>
  new Map(
    Object.entries(files).map(([path, url]) => [
      path.slice(path.lastIndexOf('/') + 1, -'.avif'.length),
      String(url),
    ]),
  )
const full = read(
  import.meta.glob('../assets/wallpapers/*.avif', { eager: true, query: '?url', import: 'default' }),
)
const tiles = read(
  import.meta.glob('../assets/wallpapers/tiles/*.avif', { eager: true, query: '?url', import: 'default' }),
)
const soft = read(
  import.meta.glob('../assets/wallpapers/soft/*.avif', { eager: true, query: '?url', import: 'default' }),
)
/** The address of a built-in picture, or nothing for one HQ draws itself. */
export const wallpaperURL = (preset: Backdrop, dark: boolean, size: 'full' | 'tile' | 'soft' = 'full') =>
  ({ full, tile: tiles, soft })[size].get(preset + (dark ? '-dark' : '-light'))
