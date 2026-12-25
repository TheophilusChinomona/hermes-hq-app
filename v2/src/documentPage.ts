import { PptxViewer, RECOMMENDED_ZIP_LIMITS } from '@aiden0z/pptx-renderer'
import { renderAsync } from 'docx-preview'
import JSZip from 'jszip'

// Runs alone in a sealed page with no network, preload or storage: see electron/documentDraw.ts.
// Workbooks are not here, because HQ opens those in its own viewer.
const most = 60 * 1024 * 1024
/** Pages, Numbers, Keynote and OpenDocument files, and templates, can hold a picture of their own first page. */
const saved = [
  'preview.jpg',
  'QuickLook/Thumbnail.jpg',
  'docProps/thumbnail.jpeg',
  'docProps/thumbnail.png',
  'Thumbnails/thumbnail.png',
]

async function unpacked(zip: JSZip, name: string) {
  const file = zip.file(name) as (JSZip.JSZipObject & { _data?: { uncompressedSize?: number } }) | null
  // A tiny file can claim to unpack to gigabytes.
  if (!file || (file._data?.uncompressedSize ?? 0) > most) return
  return file
}
async function draw(base64: string, kind: string) {
  const bytes = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0))
  const zip = await JSZip.loadAsync(bytes)
  let total = 0
  zip.forEach((_, file) => (total += (file as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0))
  if (total > most * 3) return
  const paper = document.createElement('main')
  document.body.replaceChildren(paper)
  if (/^do[ct][xm]?$/.test(kind)) {
    await renderAsync(bytes, paper, undefined, {
      inWrapper: false,
      useBase64URL: true,
      renderAltChunks: false,
      renderComments: false,
      ignoreLastRenderedPageBreak: false,
    })
    await document.fonts.ready
    await Promise.all([...document.images].map((image) => image.decode().catch(() => {})))
    const page = paper.querySelector('section')
    if (!page) return
    // Only the first page is looked at, and a page without a break in it can be very long.
    for (const other of [...paper.querySelectorAll('section')].slice(1)) other.remove()
    page.style.margin = '0'
    // A file that names no paper gets a letter page with the usual edges.
    if (!page.style.width) Object.assign(page.style, { width: '816px', minHeight: '1056px', padding: '96px', boxSizing: 'border-box' })
    const { width, height } = page.getBoundingClientRect()
    return { width, height: Math.min(height, parseFloat(getComputedStyle(page).minHeight) || width * 1.4142) }
  }
  if (/^pp[ts][xm]$/.test(kind)) {
    paper.style.width = '960px'
    const viewer = await PptxViewer.open(bytes.buffer, paper, {
      zipLimits: RECOMMENDED_ZIP_LIMITS, renderMode: 'slide', lazySlides: true, lazyMedia: true, pdfjs: false,
    })
    await document.fonts.ready
    await Promise.all([...document.images].map((image) => image.decode().catch(() => {})))
    return { slow: zip.file(/^ppt\/charts\/chart/).length > 0, width: 960, height: (960 * viewer.slideHeight) / viewer.slideWidth }
  }
  for (const name of saved) {
    const file = await unpacked(zip, name)
    if (file) return { picture: `data:image/${name.endsWith('png') ? 'png' : 'jpeg'};base64,` + (await file.async('base64')) }
  }
}
Object.assign(globalThis, { drawDocument: draw })
