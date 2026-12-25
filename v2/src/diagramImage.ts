import { pngOf } from './copyImage'
import { diagramScale } from './shared/diagram'
import { uiText } from './shared/localization'
import { toast } from './store'

export async function diagramPng(image: HTMLImageElement) {
  await image.decode()
  const { naturalWidth: w, naturalHeight: h } = image
  if (!(w && h)) throw Error('No diagram')
  const scale = diagramScale(w, h)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(w * scale))
  canvas.height = Math.max(1, Math.floor(h * scale))
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return pngOf(canvas)
}

export async function copyDiagram(image: HTMLImageElement) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await diagramPng(image) })])
    toast(uiText('Image copied'))
  } catch {
    toast(uiText('Could not copy the diagram. You can still copy its source.'))
  }
}

// Saves through the Mac's Save panel, or hands the same file to its Share menu.
export async function saveDiagram(image: HTMLImageElement, share: boolean) {
  try {
    const png = await diagramPng(image).catch(() => {
      throw Error(uiText('Could not make a picture of this diagram. You can still copy its source.'))
    })
    const data = await png.arrayBuffer()
    if ((await window.hq.call('savePhoto', { name: 'mermaid-diagram.png', data, share })) && !share)
      toast(uiText('Saved a copy.'))
  } catch (error) {
    toast(error)
  }
}
