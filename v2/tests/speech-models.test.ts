import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, truncate, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelFor, modelSize, SpeechModels, spokenLanguages, type SpeechModel } from '../electron/speechModels'

test('each offered language has a model, and one HQ cannot hear has none', () => {
  for (const id of spokenLanguages) assert.ok(modelFor(id), id)
  assert.equal(modelFor('en-NZ')!.model.id, modelFor('en-US')!.model.id)
  assert.equal(modelFor('de')!.model.id, 'kroko-de-2025-08')
  // The larger model knows these by one full name only.
  assert.equal(modelFor('ja')!.language, 'ja-JP')
  assert.equal(modelFor('ar-SA')!.language, 'ar-AR')
  assert.equal(modelFor('no')!.language, 'nb-NO')
  assert.equal(modelFor('pt-PT')!.language, 'pt-PT')
  assert.equal(modelFor('zh-Hans-CN')!.language, 'zh-CN')
  for (const id of ['zh-HK', 'zh-TW', 'zh-Hant', 'th-TH', 'constructor', 'not a language']) assert.equal(modelFor(id), undefined, id)
  for (const id of ['en', 'es', 'fr', 'de', 'it'])
    for (const file of modelFor(id)!.model.files) assert.match(file.sha256, /^[a-f0-9]{64}$/)
  assert.ok(modelSize(modelFor('en')!.model) < 80e6)
})

const sound = Buffer.from('a small model'.repeat(5000)), tokens = Buffer.from('tokens')
const entry = (name: string, data: Buffer) => ({ name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') })
const model: SpeechModel = {
  id: 'small', from: 'https://models.example.com/', files: [entry('encoder.onnx', sound), entry('tokens.txt', tokens)],
}
const pick = (language: string) => (language === 'xx' ? undefined : { model, language })
async function folder(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'hq-speech-'))
  try { await run(root) } finally { await rm(root, { recursive: true, force: true }) }
}

test('a download continues after a dropped connection, is checked, and can be removed', () => folder(async (root) => {
  const asked: string[] = []
  let drops = 1
  const models = new SpeechModels(root, async (url, { headers }) => {
    asked.push(url.split('/').at(-1) + ' ' + (headers.Range ?? 'all'))
    const all = url.endsWith('tokens.txt') ? tokens : sound
    const from = +(headers.Range?.match(/\d+/)?.[0] ?? 0)
    const rest = new Uint8Array(all.subarray(from))
    if (all === sound && drops-- > 0) return new Response(rest.slice(0, 1000))
    return new Response(rest, { status: headers.Range ? 206 : 200 })
  }, () => 'en-US', pick)
  assert.deepEqual(await models.status({ language: 'xx' }), { state: 'unavailable', language: '' })
  assert.deepEqual(await models.status({ language: 'system' }),
    { state: 'missing', language: 'en-US', size: sound.length + tokens.length })
  assert.equal(await models.installed('system'), undefined)
  // Two windows asking at once share one download.
  const both = Promise.all([models.status({ language: 'en', install: true }), models.status({ language: 'en', install: true })])
  assert.deepEqual((await both).map((x) => x.state), ['installed', 'installed'])
  assert.deepEqual(asked, ['encoder.onnx all', 'encoder.onnx bytes=1000-', 'tokens.txt all'])
  const found = await models.installed('en')
  assert.deepEqual(await readFile(join(found!.folder, 'encoder.onnx')), sound)
  await truncate(join(found!.folder, 'encoder.onnx'), 5)
  assert.equal((await models.status({ language: 'en' })).state, 'missing')
  assert.equal((await models.status({ language: 'en', remove: true })).state, 'missing')
  await assert.rejects(stat(found!.folder))
}))

test('a changed file is never used, and a leftover part is not trusted', () => folder(async (root) => {
  const wrong = Buffer.from(sound)
  wrong[9] ^= 1
  await mkdir(join(root, 'small'))
  await writeFile(join(root, 'small/encoder.onnx.part'), wrong)
  let good = true
  const models = new SpeechModels(root, async (url) =>
    new Response(new Uint8Array(url.endsWith('tokens.txt') ? tokens : good ? sound : wrong)), () => 'en-US', pick)
  assert.equal((await models.status({ language: 'en', install: true })).state, 'installed')
  await models.status({ language: 'en', remove: true })
  good = false
  await assert.rejects(models.status({ language: 'en', install: true }), /one piece/)
  assert.equal(await models.installed('en'), undefined)
  assert.equal((await models.status({ language: 'en' })).received, undefined)
}))
