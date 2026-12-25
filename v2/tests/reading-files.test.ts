import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Files } from '../electron/files'
import { MediaStreams } from '../electron/mediaStreams'
import { OpenedFiles } from '../electron/openedFiles'
import { RemoteFiles } from '../electron/remoteFiles'
import { DocumentPreviews } from '../electron/documentPreview'
import { documentPage, viewablePicture } from '../electron/convertPicture'
import { drawnDocument, isPicture } from '../src/shared/pictures'
import { attachmentOf } from '../src/shared/messages'
import { matchParts, pageNumber, pageText, pdfMatches, zoomTo } from '../src/shared/pdfText'
import { allowsRead } from '../src/shared/readOnly'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
  'base64',
)
const mac = { skip: process.platform !== 'darwin' }
async function folder(t: import('node:test').TestContext) {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'hq-reading-')))
  t.after(() => rm(path, { force: true, recursive: true }))
  return path
}
const convert = (from: string, to: string, format: string) =>
  execFileSync('/usr/bin/sips', ['-s', 'format', format, from, '--out', to], { stdio: 'ignore' })

test('an iPhone photo, a TIFF and an SVG count as pictures, and are still sent as files', () => {
  for (const name of ['photo.HEIC', 'photo.heif', 'scan.tif', 'scan.tiff', 'logo.svg', 'oak.png'])
    assert(isPicture(attachmentOf('/Users/me/' + name)), name)
  for (const name of ['notes.md', 'plan.pdf', 'heic'])
    assert(!isPicture(attachmentOf('/Users/me/' + name)), name)
  assert(
    !isPicture({
      mime: 'text/uri-list',
      name: 'https://example.com/logo.svg',
      path: 'https://example.com/logo.svg',
    }),
  )
  assert.equal(attachmentOf('/Users/me/photo.heic').mime.startsWith('image/'), false)
})

test('HEIC and TIFF files are drawn on this Mac, and a damaged one stays a plain file', mac, async (t) => {
  const dir = await folder(t)
  await writeFile(join(dir, 'oak.png'), png)
  convert(join(dir, 'oak.png'), join(dir, 'oak.tiff'), 'tiff')
  convert(join(dir, 'oak.png'), join(dir, 'oak.heic'), 'heic')
  await writeFile(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>')
  await writeFile(join(dir, 'broken.heic'), 'This is not a picture')
  const files = new Files(dir, false)
  const type = async (name: string) => {
    const value = await files.inspectTile(join(dir, name))
    return [value.type, value.data?.slice(0, value.data.indexOf(','))]
  }
  assert.deepEqual(await type('oak.tiff'), ['image', 'data:image/png;base64'])
  assert.deepEqual(await type('oak.heic'), ['image', 'data:image/jpeg;base64'])
  assert.deepEqual(await type('logo.svg'), ['image', 'data:image/svg+xml;base64'])
  assert.deepEqual(await type('broken.heic'), ['other', undefined])
  const drawn = await viewablePicture('oak.tiff', await readFile(join(dir, 'oak.tiff')))
  assert.equal(drawn?.data.subarray(1, 4).toString(), 'PNG')
  assert.equal(await viewablePicture('oak.txt', png), undefined)
})

test('a PDF opens whole in the viewer, and never for a small tile', async (t) => {
  const dir = await folder(t)
  const path = join(dir, 'plan.pdf')
  await writeFile(path, '%PDF-1.4 sample')
  const files = new Files(dir, false)
  const full = await files.inspectTile(path)
  assert.deepEqual([full.type, Buffer.from(full.data!, 'base64').toString()], ['pdf', '%PDF-1.4 sample'])
  assert.equal((await files.inspectTile(path, false)).type, 'other')
})

test('gateway PDFs and photos download through the chat that has them', async () => {
  let owner = 'ivy',
    size = 15,
    downloads = 0
  const opened: OpenedFiles[] = []
  const files = new RemoteFiles(
    async () => ({ size }),
    async () => {
      downloads++
      return new Response('%PDF-1.4 sample')
    },
    new MediaStreams(),
    () => owner,
  )
  opened.push((files.opened = new OpenedFiles(files)))
  const ref = { profile: 'otto', sid: 'studio', path: '/design/plan.pdf' }
  const preview = await files.preview(ref)
  assert.equal(preview.type, 'pdf')
  assert(preview.sourceId)
  assert.equal((await files.preview(ref, false)).type, 'other')
  size = 49 * 1024 * 1024
  assert.equal((await files.preview(ref)).type, 'other')
  assert.equal(downloads, 1)
  const logo = await files.preview({ ...ref, path: '/design/logo.svg' })
  assert.match(logo.data!, /^data:image\/svg\+xml;base64,/)
  owner = 'juno'
  assert.throws(() => opened[0].name(preview.sourceId!))
})

test('Quick Look reads a private copy of the opened file and cleans it up', async (t) => {
  const dir = await folder(t)
  const seen: string[] = []
  const names: Record<string, string> = { doc: 'Plan.docx', odd: '../../.Budget.numbers', bin: 'tool.bin' }
  let reads = 0,
    broken = true
  const documents = new DocumentPreviews({
    temp: () => dir,
    opened: {
      name: (token) => {
        if (!names[token]) throw Error('Reopen the original file before continuing.')
        return names[token]
      },
      bytes: async () => {
        reads++
        if (broken) throw Error('The gateway is offline.')
        return Buffer.from('words')
      },
    },
    firstPage: async (path) => {
      seen.push(path)
      return 'data:image/png;base64,AAAA'
    },
    quickLook: (path, name) => {
      seen.push(path)
      assert.equal(name, 'Plan.docx')
    },
  })
  await assert.rejects(documents.request({ token: 'doc' }), /offline/)
  broken = false
  assert.equal(await documents.request({ token: 'doc' }), 'data:image/png;base64,AAAA')
  assert.equal(await documents.request({ token: 'doc', open: true }), undefined)
  assert.equal(reads, 2)
  assert.equal(seen[0], seen[1])
  assert.equal(await readFile(seen[0], 'utf8'), 'words')
  assert.equal(basename(seen[0]), 'Plan.docx')
  // A name can never leave its folder, and an unknown type is not drawn on its own.
  await documents.request({ token: 'odd' })
  assert(seen[2].startsWith(join(dir, 'hq-look-')) && !/[\\/]\./.test(seen[2].slice(dir.length)))
  assert.equal(await documents.request({ token: 'bin' }), undefined)
  assert.equal(reads, 3)
  delete names.doc
  await assert.rejects(documents.request({ token: 'doc', open: true }), /Reopen/)
  documents.clear()
  assert(!existsSync(seen[0]))
  assert(allowsRead('filePreview', { token: 'doc' }))
})

test('Word, PowerPoint, Pages, Numbers, Keynote, RTF and old Excel files have a drawn page', () => {
  for (const type of ['doc', 'docx', 'ppt', 'pptx', 'pages', 'numbers', 'key', 'rtf', 'xls'])
    assert(drawnDocument('Plan.' + type), type)
  for (const type of ['zip', 'app', 'keys', 'txt']) assert(!drawnDocument('Plan.' + type), type)
})

test('PDF find crosses pieces and lines, ignores case and maps back to the drawn words', () => {
  const one = pageText([{ str: 'The Wal' }, { str: 'nut', hasEOL: true }, { str: 'board and a WALNUT' }])
  const pages = [one, undefined, pageText([{ str: 'No match' }])]
  const found = pdfMatches(pages, ' walnut  board ')
  assert.deepEqual(found, [{ page: 0, start: 4, end: 16 }])
  assert.deepEqual(matchParts(one, found[0]), [
    { piece: 0, from: 4, to: 7 },
    { piece: 1, from: 0, to: 3 },
    { piece: 2, from: 0, to: 5 },
  ])
  assert.equal(pdfMatches(pages, 'WALNUT').length, 2)
  assert.deepEqual(pdfMatches(pages, '   '), [])
  // A letter whose small form is longer keeps every later place right.
  assert.deepEqual(pdfMatches([pageText([{ str: 'İ oak' }])], 'oak'), [{ page: 0, start: 2, end: 5 }])
  assert.deepEqual(
    ['3', ' 12 ', '0', '13', 'x', ''].map((v) => pageNumber(v, 12)),
    [3, 12, undefined, undefined, undefined, undefined],
  )
  assert.deepEqual([zoomTo(0.1), zoomTo(1.25), zoomTo(9)], [0.5, 1.25, 4])
})

test('the first page of a document keeps the shape of its paper', mac, async (t) => {
  const dir = await folder(t)
  const source = join(dir, 'letter.txt'),
    path = join(dir, 'Letter.docx')
  await writeFile(source, 'A fictional letter about walnut boards')
  execFileSync('/usr/bin/textutil', ['-convert', 'docx', source, '-output', path])
  const page = await documentPage(path)
  assert(page?.startsWith('data:image/png;base64,'))
  const bytes = Buffer.from(page!.split(',')[1], 'base64')
  assert(bytes.readUInt32BE(20) > bytes.readUInt32BE(16), 'a portrait page is taller than it is wide')
})
