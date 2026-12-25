import { nativeImage } from 'electron'

// macOS decodes PNG and JPEG here. Any other format is left to the list.
export function shrinkPicture(data: Buffer, mime: string, edge = 480) {
  if (mime !== 'image/png' && mime !== 'image/jpeg') return
  const image = nativeImage.createFromBuffer(data)
  if (image.isEmpty()) return
  const { width, height } = image.getSize()
  const scale = edge / Math.max(width, height)
  if (scale >= 1)
    return data.length <= 256 * 1024 ? { data, mime } : { data: image.toJPEG(82), mime: 'image/jpeg' }
  const small = image.resize({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    quality: 'good',
  })
  return mime === 'image/png' ? { data: small.toPNG(), mime } : { data: small.toJPEG(82), mime }
}
