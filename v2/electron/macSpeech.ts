import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

type Run = (file: string, args: string[], options: { timeout: number }) => Promise<unknown>
const wordsPerMinute = 175
/** A Mac voice as a clip, for a conversation that plays on another speaker than the Mac's own output. */
export async function macSpeech(
  q: { text: string; voice: string; speed: number },
  run: Run = promisify(execFile),
) {
  const { text, voice, speed } = q ?? {}
  if (typeof text !== 'string' || !text.trim() || text.length > 40000) throw Error('Read a shorter passage.')
  if (typeof voice !== 'string' || !/^[\p{L}\p{N}][^\p{C}]{0,199}$/u.test(voice))
    throw Error('Choose a voice on this Mac.')
  if (typeof speed !== 'number' || !(speed >= 0.25 && speed <= 4))
    throw Error('Choose a supported speaking speed.')
  const dir = await mkdtemp(join(tmpdir(), 'hqbot-speech-'))
  try {
    const words = join(dir, 'words.txt'),
      sound = join(dir, 'speech.wav')
    await writeFile(words, text, { mode: 0o600 })
    await run(
      '/usr/bin/say',
      [
        '-v',
        voice,
        '-r',
        String(Math.round(wordsPerMinute * speed)),
        '-o',
        sound,
        '--data-format=LEI16@22050',
        '-f',
        words,
      ],
      { timeout: 60000 },
    )
    return Uint8Array.from(await readFile(sound)).buffer
  } catch {
    throw Error('Could not read this message aloud.')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
