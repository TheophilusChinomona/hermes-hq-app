import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, jasper } from './support/fixture'
import { slideFile, wordFile } from './support/documents'

test.skip(process.platform !== 'win32', 'What macOS does with its own services, HQ does itself on Windows.')
test.use({ withAgent: true })

test('the first page of Office and rich text files is drawn on a PC', async ({ hq: { page, dir, server } }, info) => {
  test.setTimeout(120_000)
  const at = (name: string) => join(dir, '.hermes/profiles/jasper', name)
  const files = {
    'Letter.docx': await wordFile('A fictional letter about walnut boards'),
    'Deck.pptx': await slideFile('Walnut boards'),
    'Note.rtf': Buffer.from('{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0\\fs48 Walnut {\\b boards}\\par}'),
    'Broken.docx': Buffer.from('PK'),
  }
  for (const [name, data] of Object.entries(files)) await writeFile(at(name), data)
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = Object.keys(files).map((name) => 'MEDIA: ' + at(name)).join('\n')
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  const dialog = page.locator('.file-dialog')
  for (const name of Object.keys(files)) {
    await page.locator('.workspace-files').getByRole('button', { name: new RegExp(name.replace('.', '\\.')) }).click()
    if (name === 'Broken.docx') {
      await expect(dialog.getByText('Preview unavailable.', { exact: false })).toBeVisible({ timeout: 40_000 })
    } else {
      const picture = dialog.getByRole('img', { name: 'First page' })
      await expect(picture, name).toBeVisible({ timeout: 40_000 })
      await page.screenshot({ path: info.outputPath(name + '.png') })
      // Paper with writing on it: mostly white, with some dark.
      const dark = await picture.evaluate(async (el: HTMLImageElement) => {
        await el.decode()
        const canvas = Object.assign(document.createElement('canvas'), { width: el.naturalWidth, height: el.naturalHeight })
        const draw = canvas.getContext('2d')!
        draw.drawImage(el, 0, 0)
        const { data } = draw.getImageData(0, 0, canvas.width, canvas.height)
        let count = 0
        for (let i = 0; i < data.length; i += 4) if (data[i] < 110) count++
        return count / (data.length / 4)
      })
      expect(dark, name).toBeGreaterThan(0.0005)
      expect(dark, name).toBeLessThan(0.5)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

test('speech becomes words on a PC, with a model downloaded from Settings', async ({ hq: { page, dir, server } }, info) => {
  test.setTimeout(300_000)
  const wav = join(dir, 'spoken.wav')
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SetOutputToWaveFile($env:HQ_WAV)
$voice.Speak('The package arrives tomorrow morning. Please leave the front door open.')
$voice.Dispose()`], { env: { ...process.env, PSModulePath: '', HQ_WAV: wav } })
  await page.evaluate(async (sound) => {
    const audio = new AudioContext()
    const spoken = await audio.decodeAudioData(Uint8Array.from(atob(sound), (letter) => letter.charCodeAt(0)).buffer)
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, async value() {
      const out = audio.createMediaStreamDestination()
      const source = audio.createBufferSource()
      source.buffer = spoken
      source.connect(out)
      source.start(audio.currentTime + 1)
      source.onended = () => { document.documentElement.dataset.spoken = 'true' }
      return out.stream
    } })
  }, (await readFile(wav)).toString('base64'))
  await jasper(page)
  const talk = page.getByRole('button', { name: 'Start voice input' })
  const settings = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
    await dialog.getByRole('navigation').getByRole('button', { name: 'Voice & microphone' }).click()
    return dialog
  }
  let dialog = await settings()
  await dialog.getByLabel('Live words', { exact: true }).selectOption('mac')
  await dialog.getByLabel('Speech language').selectOption('en-US')
  await expect(dialog.getByText('Download the speech model to use this language (71 MB).', { exact: false })).toBeVisible()
  await page.screenshot({ path: info.outputPath('speech-missing.png') })
  await page.keyboard.press('Escape')
  await talk.click()
  await expect(page.getByText('Download the speech model in Voice & microphone first.', { exact: false }).first()).toBeVisible()
  dialog = await settings()
  await dialog.getByRole('button', { name: 'Download model' }).click()
  await expect(dialog.getByText('Ready on this computer')).toBeVisible({ timeout: 180_000 })
  await page.screenshot({ path: info.outputPath('speech-ready.png') })
  await page.keyboard.press('Escape')
  await talk.click()
  await expect(page.getByText(/package arrives/i).first()).toBeVisible({ timeout: 30_000 })
  await page.screenshot({ path: info.outputPath('speech-live.png') })
  await expect(page.locator('html')).toHaveAttribute('data-spoken', 'true', { timeout: 30_000 })
  await page.getByRole('button', { name: 'Finish recording' }).click()
  await expect(page.locator('#composer')).toHaveValue(/package arrives tomorrow morning.*front door open/i, { timeout: 30_000 })
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
  dialog = await settings()
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(dialog.getByText('Download the speech model to use this language', { exact: false })).toBeVisible()
})
