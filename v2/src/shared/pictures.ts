import type { Attachment } from './types'

// Pictures the viewer can show although Chromium or the gateway treats the
// file as something else. Their `mime` stays as it was, so one of these is
// still sent as a file and never as a picture the Bot cannot read.
export const convertedPicture = (path: string) => /\.(?:heic|heif|tiff?)$/i.test(path)
export const vectorPicture = (path: string) => /\.svg$/i.test(path)
export const isPicture = (file: Pick<Attachment, 'mime' | 'name' | 'path'>) =>
  file.mime.startsWith('image/') ||
  (file.mime !== 'text/uri-list' &&
    file.mime !== 'inode/directory' &&
    [file.name, file.path ?? ''].some((name) => convertedPicture(name) || vectorPicture(name)))

// Documents with a drawn first page. On a Mac, any other file can still open in Quick Look.
export const drawnDocument = (name: string) =>
  /\.(?:docx?|dotx?|pptx?|potx?|xlsx?|rtf|odt|pages|numbers|key)$/i.test(name)
