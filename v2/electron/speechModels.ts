import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { LanguageStatus } from '../src/shared/liveWords'

type ModelFile = { name: string; size: number; sha256: string }
export type SpeechModel = { id: string; from: string; files: ModelFile[] }
type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>

const file = (name: string, size: number, sha256: string): ModelFile => ({ name, size, sha256 })
const small = (language: string, revision: string, files: ModelFile[]): SpeechModel => ({
  id: 'kroko-' + language + '-2025-08',
  from: `https://huggingface.co/csukuangfj/sherpa-onnx-streaming-zipformer-${language}-kroko-2025-08-06/resolve/${revision}/`,
  files,
})
// Each download is pinned to one version and checked against these before it is used.
const own: Record<string, SpeechModel> = {
  en: small('en', '572aaf4e2e0c603c3fc2a574d096e755a178faa1', [
    file('encoder.onnx', 70092599, 'd4881c57449d581e0770fd53fa66c2fdc6cd167d92ece7c715e603defc96d9d4'),
    file('decoder.onnx', 617488, '455ba38466fce8d5a57e7db68a323b684079ca4d9e1dd93a740d9b2429aae3b1'),
    file('joiner.onnx', 336817, 'd406f616736350e2a7df3e39398b78eb2fc1a2ca6973a19d3853fa3227e25b52'),
    file('tokens.txt', 6310, '396dbeb5f4858875690716084f54e90d339679d0ba3e6b5b584f3d7589254d2d'),
  ]),
  de: small('de', '887db3d083240198c2d2b99fb66cfcfe6948ced8', [
    file('encoder.onnx', 70091557, '6e83993d6967ec7a3498b055b7e85ace85b5d64d1b1e8773cb29a43a11f5edb5'),
    file('decoder.onnx', 617489, '94a29592b403c53fa2231b478637da1ab4abcef7f5e46e432098416a4a3ed562'),
    file('joiner.onnx', 336817, '28356bff070aea51ab1d725a3278e81d19f9300f860d3248a7014292264df15a'),
    file('tokens.txt', 5606, '86e8370994ff2c01149ba8c4f8709aa93cdc18914b27a717e291e96faf39a6eb'),
  ]),
  fr: small('fr', '08b84b7b7cf519be9817e9c16919d96a7a8bad91', [
    file('encoder.onnx', 70092599, 'e02facae1daf6f1f13da67ea3ace7c722516d0868d1768d78c0580bc22cc0c5b'),
    file('decoder.onnx', 617488, '6aed547570e3ab5afc05429a017cedd3a056c16df3baa5703f02461cefa25bac'),
    file('joiner.onnx', 336817, 'a51eec759bcdcaae2614686fa2a8b57417b2d420dd55a5a5558b388d35a9b2b6'),
    file('tokens.txt', 5415, 'fedfb9c844bfb2bf14171f8184863e3d617b815a8667bdd9fc9a3149fde73298'),
  ]),
  es: small('es', '20cf7a4921613397841d31168796cade5b866585', [
    file('encoder.onnx', 154878102, '2d9f5ef87d1a5257f8a6687e21501c56f3aa2fcbfcfab9364dcc4ce4e06ae81b'),
    file('decoder.onnx', 617488, 'd4ce176b94b25f7acc88717bc3f704fcf5d6e131aaac2e0cabab3885541181ee'),
    file('joiner.onnx', 336817, 'dae35df88d676e320fcdb99217328e66dcf722bf11b0f2459e14ddb5b982ded5'),
    file('tokens.txt', 6385, '1be5e0a58e05d06d327df4c6b7b5e4f8aba01da6981eb016fcaceafc6a56680f'),
  ]),
}
const many: SpeechModel = {
  id: 'nemotron-3.5-2026-06',
  from: 'https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-320ms-int8-2026-06-11/resolve/424ce58898995b713f84341f2e1492f9207a26aa/',
  files: [
    file('encoder.int8.onnx', 657601518, 'f79c3fcc149f268b54b7d5754bdc2ba5c47c16b1fc70d15728a56f6efbf60ca5'),
    file('decoder.int8.onnx', 14978075, '19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0'),
    file('joiner.int8.onnx', 9504438, '4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce'),
    file('tokens.txt', 131440, '729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a'),
  ],
}
// The languages its makers call ready, without the four that have a smaller model of their own.
const ownLocales = ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'de-DE', 'de-AT', 'de-CH', 'fr-FR', 'fr-CA', 'es-ES', 'es-MX', 'es-US']
const manyLocales = [
  'it-IT', 'pt-BR', 'pt-PT', 'nl-NL', 'tr-TR', 'ru-RU', 'ar-AR', 'hi-IN', 'ja-JP', 'ko-KR', 'vi-VN', 'uk-UA', 'pl-PL',
  'sv-SE', 'cs-CZ', 'nb-NO', 'da-DK', 'bg-BG', 'fi-FI', 'hr-HR', 'sk-SK', 'zh-CN', 'hu-HU', 'ro-RO', 'et-EE',
]
export const spokenLanguages = [...ownLocales, ...manyLocales.map((id) => (id === 'ar-AR' ? 'ar' : id))]

/** The model for a language, and the name that model has for it. Nothing for a language neither can hear. */
export function modelFor(language: string): { model: SpeechModel; language: string } | undefined {
  let base: string, script: string | undefined, region: string | undefined
  try {
    ;({ language: base, script, region } = new Intl.Locale(language.replaceAll('_', '-')))
  } catch {
    return
  }
  if (Object.hasOwn(own, base)) return { model: own[base], language: region ? base + '-' + region : base }
  // Written Chinese outside the mainland, and Cantonese, are not what this model writes.
  if (base === 'zh' && (script === 'Hant' || ['TW', 'HK', 'MO'].includes(region ?? ''))) return
  if (base === 'no') base = 'nb'
  const found = manyLocales.find((id) => id === base + '-' + region) ?? manyLocales.find((id) => id.startsWith(base + '-'))
  return found ? { model: many, language: found } : undefined
}
export const modelSize = (model: SpeechModel) => model.files.reduce((sum, one) => sum + one.size, 0)

const digest = async (path: string) => {
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part as Buffer)
  return hash.digest('hex')
}

/** The speech models kept on this computer. One download at a time, shared by every window. */
export class SpeechModels {
  private work = new Map<string, { done: Promise<void>; received: number }>()
  constructor(
    private root: string,
    private get: Fetch,
    /** What Automatic means here. */
    private preferred: () => string,
    private find = modelFor,
  ) {}
  private pick = (language: string) => this.find(language === 'system' ? this.preferred() : language)
  folder = (model: SpeechModel) => join(this.root, model.id)

  private async ready(model: SpeechModel) {
    const sizes = await Promise.all(
      model.files.map(({ name }) => stat(join(this.folder(model), name)).then((found) => found.size, () => -1)),
    )
    return sizes.every((size, at) => size === model.files[at].size)
  }
  /** The model on this computer for a language, once it is downloaded. */
  async installed(language: string) {
    const found = this.pick(language)
    if (found && !this.work.has(found.model.id) && (await this.ready(found.model)))
      return { ...found, folder: this.folder(found.model) }
  }
  async status({ language, install, remove }: { language: string; install?: boolean; remove?: boolean }): Promise<LanguageStatus> {
    const found = this.pick(language)
    if (!found) return { state: 'unavailable', language: '' }
    const { model } = found, size = modelSize(model)
    const told = { language: found.language, size }
    if (remove === true && !this.work.has(model.id)) await rm(this.folder(model), { recursive: true, force: true })
    if (!this.work.has(model.id) && (await this.ready(model))) return { ...told, state: 'installed' }
    if (install === true) {
      let work = this.work.get(model.id)
      if (!work) {
        work = { received: 0, done: Promise.resolve() }
        const running = work
        this.work.set(model.id, work)
        work.done = this.download(model, (received) => (running.received = received)).finally(() => this.work.delete(model.id))
      }
      await work.done
      return { ...told, state: (await this.ready(model)) ? 'installed' : 'missing' }
    }
    const received = this.work.get(model.id)?.received
    return { ...told, state: 'missing', ...(received === undefined ? {} : { received }) }
  }

  private async download(model: SpeechModel, progress: (received: number) => void) {
    const folder = this.folder(model)
    await mkdir(folder, { recursive: true })
    let before = 0
    for (const one of model.files) {
      const path = join(folder, one.name), part = path + '.part'
      const have = await stat(path).then((found) => found.size, () => -1)
      if (have !== one.size) {
        for (let tries = 0; ; tries++)
          try {
            await this.fetchFile(model.from + one.name, part, one.size, (received) => progress(before + received))
            if ((await digest(part)) !== one.sha256) {
              await rm(part, { force: true })
              throw Error('The speech model did not arrive in one piece.')
            }
            break
          } catch (error) {
            if (tries >= 3) throw error
            await new Promise((resolve) => setTimeout(resolve, 1000 * (tries + 1)))
          }
        await rename(part, path)
      }
      before += one.size
      progress(before)
    }
  }
  /** Goes on where an earlier try stopped, so a dropped connection never starts hundreds of megabytes over. */
  private async fetchFile(url: string, part: string, size: number, progress: (received: number) => void) {
    let at = await stat(part).then((found) => found.size, () => 0)
    if (at > size) at = 0
    if (at === size) return
    const stop = new AbortController()
    let idle = setTimeout(() => stop.abort(), 30_000)
    const out = await open(part, at ? 'r+' : 'w')
    try {
      const reply = await this.get(url, { headers: at ? { Range: `bytes=${at}-` } : {}, signal: stop.signal })
      if (!reply.ok || !reply.body) throw Error('The speech model could not be downloaded.')
      if (reply.status !== 206) at = 0
      await out.truncate(at)
      for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(idle)
        idle = setTimeout(() => stop.abort(), 30_000)
        if (at + chunk.byteLength > size) throw Error('The speech model is not the expected one.')
        await out.write(chunk, 0, chunk.byteLength, at)
        at += chunk.byteLength
        progress(at)
      }
      if (at !== size) throw Error('The download stopped early.')
    } finally {
      clearTimeout(idle)
      stop.abort()
      await out.close()
    }
  }
}
