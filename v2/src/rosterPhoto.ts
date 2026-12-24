import { linkedPhoto } from './shared/linkedBots'

// Another gateway’s list draws these at 60 points or less.
const side = 128
const small = new Map<string, string | null>()

async function shrink(image: string) {
  const picture = new Image()
  picture.src = image
  await picture.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const dim = Math.min(picture.naturalWidth, picture.naturalHeight)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, (picture.naturalWidth - dim) / 2, (picture.naturalHeight - dim) / 2, dim, dim, 0, 0, side, side)
  return linkedPhoto(canvas.toDataURL('image/webp', 0.85)) ?? ''
}

/** A small copy of a Bot’s photo for this Mac’s other gateway windows.
 * Undefined while it is being drawn; `ready` runs once it can be sent. */
export function rosterPhoto(image: string, ready: () => void): string | undefined {
  const known = small.get(image)
  if (known !== undefined) return known ?? undefined
  if (small.size >= 500) small.clear()
  small.set(image, null)
  void shrink(image).catch(() => '').then((copy) => {
    small.set(image, copy)
    ready()
  })
}
