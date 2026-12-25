import type { NativeImage } from 'electron'

const limit = 500,
  bytes = 400_000
const picture = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/

/** Bots' faces for alerts, kept in memory so an alert has one after its window closes. */
export class AlertFaces {
  private faces = new Map<string, NativeImage>()
  constructor(private decode: (url: string) => NativeImage) {}
  put(rows: unknown) {
    if (!Array.isArray(rows) || rows.length > limit) throw Error('Choose the Bot faces to show in alerts.')
    for (const row of rows) {
      const { profile, png } = (row ?? {}) as { profile?: unknown; png?: unknown }
      if (typeof profile !== 'string' || !profile || profile.length > 512) continue
      if (png === null) this.faces.delete(profile)
      if (typeof png !== 'string' || png.length > bytes || !picture.test(png)) continue
      const image = this.decode(png)
      const { width, height } = image.getSize()
      if (image.isEmpty() || width > 512 || height > 512) continue
      if (this.faces.has(profile) || this.faces.size < limit) this.faces.set(profile, image)
    }
  }
  get(profile: string) {
    return this.faces.get(profile)
  }
}
