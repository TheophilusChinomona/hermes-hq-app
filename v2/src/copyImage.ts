import { uiText } from './shared/localization'
import { toast } from './store'

export async function pngOf(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(Error('No image'))), 'image/png'),
  )
}

// The clipboard takes PNG only, so any picture is drawn once at its own size.
// `over` is markup drawn on top of the picture.
export async function copyImage(image: HTMLImageElement, over?: HTMLCanvasElement | null) {
  try {
    await image.decode()
    const { naturalWidth: w, naturalHeight: h } = image
    if (!(w && h)) throw Error('No image')
    const scale = Math.min(1, 8192 / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    if (over) context.drawImage(over, 0, 0, canvas.width, canvas.height)
    const png = await pngOf(canvas)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    toast(uiText('Image copied'))
    return true
  } catch {
    toast(uiText('Couldn’t copy the image. Save a copy instead.'))
    return false
  }
}
