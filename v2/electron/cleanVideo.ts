import { open, type FileHandle } from 'node:fs/promises'

// Removes where an MP4 or QuickTime video was filmed, and with what. The notes are blanked in place, so no sample
// moves, nothing is encoded again and a long video takes no longer than a short one.
type Box = { type: string; at: number; body: number; end: number }
const maxIndex = 256 * 1024 * 1024
const damaged = () => Error('damaged video')

function* boxes(data: Buffer, from: number, to: number): Generator<Box> {
  let at = from
  while (at + 8 <= to) {
    let size = data.readUInt32BE(at),
      body = at + 8
    // QuickTime ends a list with a zero word.
    if (size === 0) return
    if (size === 1) {
      if (at + 16 > to) throw damaged()
      size = Number(data.readBigUInt64BE(at + 8))
      body = at + 16
    }
    if (at + size > to || at + size < body) throw damaged()
    yield { type: data.toString('latin1', at + 4, at + 8), at, body, end: at + size }
    at += size
  }
}
const child = (data: Buffer, box: Box | undefined, type: string) =>
  box && [...boxes(data, box.body, box.end)].find((b) => b.type === type)
function blank(data: Buffer, box: Box) {
  data.write('free', box.at + 4, 'latin1')
  data.fill(0, box.body, box.end)
}
/** The bytes of a track's samples in the file, from its chunk and size tables. */
function samples(data: Buffer, table: Box | undefined): [number, number][] {
  const sizes = child(data, table, 'stsz')
  const runs = child(data, table, 'stsc')
  const wide = child(data, table, 'co64')
  const chunks = wide ?? child(data, table, 'stco')
  if (!sizes || !runs || !chunks) return []
  const same = data.readUInt32BE(sizes.body + 4)
  const total = data.readUInt32BE(sizes.body + 8)
  const count = data.readUInt32BE(chunks.body + 4)
  const entries = data.readUInt32BE(runs.body + 4)
  const found: [number, number][] = []
  let sample = 0,
    run = 0
  for (let chunk = 1; chunk <= count && sample < total; chunk++) {
    while (run + 1 < entries && data.readUInt32BE(runs.body + 8 + (run + 1) * 12) <= chunk) run++
    const per = data.readUInt32BE(runs.body + 8 + run * 12 + 4)
    let bytes = 0
    for (let i = 0; i < per && sample < total; i++, sample++)
      bytes += same || data.readUInt32BE(sizes.body + 12 + sample * 4)
    const at = chunks.body + 8 + (chunk - 1) * (wide ? 8 : 4)
    found.push([wide ? Number(data.readBigUInt64BE(at)) : data.readUInt32BE(at), bytes])
  }
  return found
}
/** Blanks the notes in a movie's index. Returns the parts of the file that hold a camera's own data track. */
export function cleanIndex(data: Buffer) {
  const tracks: [number, number][] = []
  let changed = false
  const notes = (box: Box) => {
    for (const part of boxes(data, box.body, box.end))
      if (['udta', 'meta', 'uuid'].includes(part.type)) {
        blank(data, part)
        changed = true
      }
  }
  const movie = [...boxes(data, 0, data.length)].find((b) => b.type === 'moov')
  if (!movie) throw damaged()
  // A compressed index would hide its notes.
  if (child(data, movie, 'cmov')) throw damaged()
  notes(movie)
  for (const track of boxes(data, movie.body, movie.end)) {
    if (track.type !== 'trak') continue
    notes(track)
    const media = child(data, track, 'mdia')
    if (media) notes(media)
    const handler = child(data, media, 'hdlr')
    // Action cameras and drones record a location beside every frame, in a track of its own.
    if (!handler || !['meta', 'camm'].includes(data.toString('latin1', handler.body + 8, handler.body + 12)))
      continue
    tracks.push(...samples(data, child(data, child(data, media, 'minf'), 'stbl')))
    blank(data, track)
    changed = true
  }
  return { changed, tracks }
}

async function read(file: FileHandle, at: number, length: number) {
  const data = Buffer.alloc(length)
  const { bytesRead } = await file.read(data, 0, length, at)
  if (bytesRead !== length) throw damaged()
  return data
}
async function erase(file: FileHandle, at: number, length: number, size: number) {
  if (at < 0 || length < 0 || at + length > size) throw damaged()
  const zeros = Buffer.alloc(Math.min(length, 1024 * 1024))
  for (let done = 0; done < length; done += zeros.length)
    await file.write(zeros, 0, Math.min(zeros.length, length - done), at + done)
}
/** Whether this is a movie at all. A renamed file is not this module's business. */
export function isMovie(head: Buffer) {
  const type = head.toString('latin1', 4, 8)
  return type === 'ftyp'
    ? !/^(?:hei[cxms]|hev[cxms]|mif1|msf1|avi[fs])/.test(head.toString('latin1', 8, 12))
    : ['moov', 'mdat', 'wide', 'free', 'skip'].includes(type)
}
/** Cleans the movie at `path`, which must be our own copy when `write` is set. True when it held something to remove. */
export async function cleanVideo(path: string, write: boolean) {
  const file = await open(path, write ? 'r+' : 'r')
  try {
    const { size } = await file.stat()
    let at = 0,
      changed = false,
      found = false
    while (at + 8 <= size) {
      const head = await read(file, at, Math.min(16, size - at))
      const type = head.toString('latin1', 4, 8)
      let length = head.readUInt32BE(0)
      if (length === 1) {
        if (head.length < 16) throw damaged()
        length = Number(head.readBigUInt64BE(8))
      } else if (length === 0) length = size - at
      if (length < 8 || at + length > size) throw damaged()
      if (type === 'moov') {
        if (length > maxIndex) throw damaged()
        found = true
        const index = await read(file, at, length)
        const result = cleanIndex(index)
        if (result.changed) {
          changed = true
          if (write) {
            for (const [start, bytes] of result.tracks) await erase(file, start, bytes, size)
            await file.write(index, 0, index.length, at)
          }
        }
      } else if (['uuid', 'meta', 'udta'].includes(type)) {
        changed = true
        if (write) {
          await file.write(Buffer.from('free', 'latin1'), 0, 4, at + 4)
          const body = head.readUInt32BE(0) === 1 ? 16 : 8
          await erase(file, at + body, length - body, size)
        }
      }
      at += length
    }
    if (!found) throw damaged()
    if (write) await file.sync()
    return changed
  } finally {
    await file.close()
  }
}
