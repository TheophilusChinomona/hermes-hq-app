import { getDocument, GlobalWorkerOptions, PasswordResponses, TextLayer } from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'

GlobalWorkerOptions.workerSrc = Object.values(
  import.meta.glob<string>('../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs', {
    query: '?worker&url',
    import: 'default',
    eager: true,
  }),
)[0]

// The app's page may not fetch anything. Character maps (documents in Chinese,
// Japanese or Korean without their own) and picture decoders are part of the
// app and load only when a document asks for one.
const data = {
  ...import.meta.glob<string>('../../node_modules/pdfjs-dist/cmaps/*.bcmap', {
    query: '?url&inline',
    import: 'default',
  }),
  ...import.meta.glob<string>('../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm', {
    query: '?url&inline',
    import: 'default',
  }),
}
const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
class BundledData {
  async fetch({ filename }: { filename: string }) {
    const load = Object.entries(data).find(([path]) => path.endsWith('/' + filename))?.[1]
    if (!load) throw Error('This document needs a file HQ does not include.')
    const url = await load()
    return decode(url.slice(url.indexOf(',') + 1))
  }
}

export type { PDFDocumentProxy, PDFPageProxy }
export { TextLayer }

/** Opens the bytes of one PDF. Nothing inside it can run, fetch or save. */
export function openPDF(base64: string, ask: (answer: (password: string) => void, wrong: boolean) => void) {
  const task = getDocument({
    data: decode(base64),
    BinaryDataFactory: BundledData,
    cMapUrl: 'cmaps/',
    cMapPacked: true,
    wasmUrl: 'wasm/',
    useWorkerFetch: false,
    disableWorkerRendering: true,
    enableXfa: false,
    stopAtErrors: false,
    verbosity: 0,
  })
  task.onPassword = (answer: (password: string) => void, reason: number) =>
    ask(answer, reason === PasswordResponses.INCORRECT_PASSWORD)
  return task
}
