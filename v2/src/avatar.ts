// Decode user-chosen pictures into a small square. The profile API accepts
// raster data URLs and caps them at two megabytes.
export type PortraitFrame={zoom:number;x:number;y:number}
export const centeredPortrait:PortraitFrame={zoom:1,x:50,y:50}
export function cropBox(width:number,height:number,frame:PortraitFrame){
  const dim=Math.min(width,height)/Math.min(4,Math.max(1,frame.zoom))
  return {left:(width-dim)*Math.max(0,Math.min(100,frame.x))/100,
    top:(height-dim)*Math.max(0,Math.min(100,frame.y))/100,dim}
}
export async function squareAvatar(file: File, size = 384, frame=centeredPortrait) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Choose a PNG, JPEG, or WebP image.')
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose an image smaller than 20 MB.')
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const {left,top,dim}=cropBox(image.width,image.height,frame)
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, left, top, dim, dim, 0, 0, size, size)
    return canvas.toDataURL('image/webp', 0.9)
  } finally {
    image.close()
  }
}
