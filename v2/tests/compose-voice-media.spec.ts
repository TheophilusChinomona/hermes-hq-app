import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { fakeInput } from './support/fake-input'
import { expect, isolateTestPointer, jasper, test } from './support/fixture'
import { services } from './support/services'

test.use({ withAgent: true })
const transcribed = 'Bring the oak samples.'
async function speech(page: Page, server: Parameters<typeof services>[0]) {
  services(server, (q) => (q.path === '/api/audio/transcribe' ? { transcript: transcribed } : 404))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await settings.getByRole('switch', { name: 'Gateway transcription' }).click()
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await fakeInput(page)
}
async function press(page: Page, name: string) {
  const mic = page.getByRole('button', { name })
  await mic.click({ trial: true })
  const box = (await mic.boundingBox())!
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  return at
}

test('holding the mic dictates and sends on release, sliding left cancels, and a click goes on hands-free', async ({
  hq: { page, server, app },
}, info) => {
  await isolateTestPointer(app, page)
  await jasper(page)
  await speech(page, server)
  const field = page.locator('#composer')
  const sends = () => server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.text)
  const row = page.locator('.composer .listening')
  await field.fill('For Friday:')
  await press(page, 'Start voice input')
  await expect(row).toContainText('Release to send')
  await page.screenshot({ path: info.outputPath('hold-to-dictate.png'), scale: 'css' })
  await page.waitForTimeout(1100)
  await page.mouse.up()
  await expect.poll(sends).toEqual(['For Friday: ' + transcribed])
  await expect(field).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)

  await field.fill('Keep these words')
  const at = await press(page, 'Start voice input')
  await page.waitForTimeout(1100)
  await page.mouse.move(at.x - 160, at.y)
  await expect(row).toContainText('Release to cancel')
  await page.mouse.up()
  await expect(row).toHaveCount(0)
  await expect(field).toHaveValue('Keep these words')

  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(row).toBeVisible()
  await page.waitForTimeout(1200)
  await expect(row).toBeVisible()
  await page.getByRole('button', { name: 'Finish recording' }).click()
  await expect(field).toHaveValue('Keep these words ' + transcribed)
  expect(sends()).toHaveLength(1)
})

test('a dictation longer than ten seconds asks before it is thrown away', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  await speech(page, server)
  const row = page.locator('.composer .listening')
  const discard = page.getByRole('button', { name: 'Discard recording' })
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(page.locator('.wave i').first()).toBeVisible()
  await discard.click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await page.waitForTimeout(10_600)
  await discard.click()
  const confirm = page.getByRole('dialog', { name: /^Delete This 0:1\d Dictation\?$/ })
  await expect(confirm).toBeVisible()
  await page.screenshot({ path: info.outputPath('delete-dictation.png'), scale: 'css' })
  await confirm.getByRole('button', { name: 'Keep Dictating' }).click()
  await expect(row).toBeVisible()
  await discard.click()
  await confirm.getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('')
})

test('a voice memo recorded during a reply waits in the queue under its own name', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await fakeInput(page)
  await page.locator('#composer').fill('hold the print')
  await page.locator('#composer').press('Enter')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  await dialog.getByRole('switch', { name: 'Include transcript' }).click()
  await dialog.getByRole('button', { name: 'Record voice memo' }).press('Enter')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await dialog.getByRole('button', { name: 'Send memo' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(2)
  expect(server.calls.findLast((c) => c.method === 'prompt.submit')!.params).toMatchObject({
    queued: true,
    text: expect.stringContaining('Voice memo transcript:'),
  })
  await expect(page.locator('.queue')).toContainText(/Voice memo 0:0\d/)
  await expect(page.locator('.queue')).not.toContainText('MEDIA:')
})

test('holding the mic in Voice memo mode records into the recorder and sends on release', async ({
  hq: { page, server, app },
}) => {
  await isolateTestPointer(app, page)
  await jasper(page)
  await page.evaluate(() => {
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem(
      'hq.settings',
      JSON.stringify({
        ...prefs,
        memoTranscription: false,
        appearance: { ...prefs.appearance, 'hq.voice.micButtonMode': 'memo' },
      }),
    )
  })
  await page.reload()
  await fakeInput(page)
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  await press(page, 'Record voice memo')
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toHaveText('Recording…')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await page.mouse.up()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  // A quick click records hands-free, as on iPhone. The keyboard opens the recorder at rest.
  await page.getByRole('button', { name: 'Record voice memo' }).click()
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toHaveText('Recording hands-free')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await dialog.getByRole('button', { name: 'Discard' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: 'Record voice memo' }).press('Enter')
  await expect(dialog.getByRole('button', { name: 'Record voice memo' })).toBeVisible()
  await expect(dialog.locator('time')).toHaveText('0:00')
})

test('the camera takes one photo into the draft and turns off with its window', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  await page.evaluate(() => {
    const root = document.documentElement
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 })
    const paint = canvas.getContext('2d')!
    const tracks: MediaStreamTrack[] = []
    setInterval(() => {
      paint.fillStyle = '#356a78'
      paint.fillRect(0, 0, 640, 360)
      root.dataset.camera = String(tracks.filter((track) => track.readyState === 'live').length)
    }, 40)
    const camera = (id: string) =>
      ({ kind: 'videoinput', deviceId: id, label: 'Camera ' + id, groupId: '' }) as MediaDeviceInfo
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
      configurable: true,
      value: async () => [camera('one'), camera('two')],
    })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async (request: MediaStreamConstraints) => {
        root.dataset.asked = JSON.stringify(request)
        const stream = canvas.captureStream(25)
        tracks.push(...stream.getTracks())
        return stream
      },
    })
  })
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Camera' }).click()
  const sheet = page.getByRole('dialog', { name: 'Camera' })
  const take = sheet.getByRole('button', { name: 'Take photo' })
  await expect(take).toBeEnabled()
  await sheet.getByRole('button', { name: 'Grid Overlay' }).click()
  await page.screenshot({ path: info.outputPath('camera.png'), scale: 'css' })
  await sheet.getByRole('button', { name: 'Switch camera' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-asked', /"exact":"two"/)
  await expect(page.locator('html')).toHaveAttribute('data-asked', /"audio":false/)
  await expect(take).toBeEnabled()
  await take.click()
  await expect(page.locator('html')).toHaveAttribute('data-camera', '0')
  await sheet.getByRole('button', { name: 'Retake' }).click()
  await expect(take).toBeEnabled()
  await take.click()
  await sheet.getByRole('button', { name: 'Use Photo' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('data-camera', '0')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.calls.filter((c) => c.method === 'image.attach_bytes').length).toBe(1)
})

test('markup on a draft photo takes its place, and a failed upload can be tried again or removed', async ({
  hq: { page, server, app, dir },
}, info) => {
  await jasper(page)
  const data = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 200 })
    const paint = canvas.getContext('2d')!
    paint.fillStyle = '#c98b4a'
    paint.fillRect(0, 0, 320, 200)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const paths = ['oak.png', 'ash.png'].map((name) => join(dir, name))
  for (const path of paths) await writeFile(path, Buffer.from(data, 'base64'))
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
  }, paths)
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Add files' }).click()
  const chips = page.locator('.attachment-tray .file-chip')
  await expect(chips).toHaveCount(2)
  await chips.first().getByRole('button').first().click()
  const viewer = page.getByRole('dialog', { name: 'oak.png' })
  await viewer.getByRole('button', { name: 'Markup', exact: true }).click()
  await viewer.locator('canvas').press('Space')
  await viewer.locator('canvas').press('Space')
  await viewer.getByRole('button', { name: 'Apply Markup' }).click()
  await expect(viewer).toHaveCount(0)
  await expect(chips).toHaveCount(2)
  await expect(chips.first()).toContainText('oak-marked.png')
  await expect(chips.last()).toContainText('ash.png')

  const answer = server.answer.bind(server)
  let refuse = true
  server.answer = (profile, method, params) => {
    if (refuse && method === 'image.attach_bytes' && params.filename === 'ash.png')
      throw Error('The gateway is out of space.')
    return answer(profile, method, params)
  }
  await page.locator('#composer').fill('Compare these')
  await page.locator('#composer').press('Enter')
  const message = page.locator('.message.user').last()
  await expect(message).toContainText('Upload failed')
  await page.screenshot({ path: info.outputPath('upload-failed.png'), scale: 'css' })
  await message.getByRole('button', { name: 'Try again · ash.png' }).click()
  await expect(message.getByRole('button', { name: 'Remove ash.png' })).toBeVisible()
  await message.getByRole('button', { name: 'Remove ash.png' }).click()
  await expect(message.locator('.photo-tile')).toHaveCount(1)
  await expect(message).not.toContainText('Upload failed')
  refuse = false
  await message.getByRole('button', { name: 'Retry' }).click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  const uploads = server.calls.filter((c) => c.method === 'image.attach_bytes').map((c) => c.params.filename)
  expect(uploads.filter((name) => name === 'oak-marked.png')).toHaveLength(1)
})
