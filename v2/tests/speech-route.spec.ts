import { jasper, test, expect } from './support/fixture'
import { services } from './support/services'

test('read-aloud recovers only the unplayed sentences and output loss stops a pending clip', async ({
  hq: { server, page },
}) => {
  await jasper(page)
  const text = 'A first sample. Another sample! Last sample.'
  server.threads.get('jasper-main')!.push({ role: 'assistant', row_id: 853, text })
  const clip = { data_url: 'data:audio/mpeg;base64,YQ==' }
  const calls: string[] = []
  let delayed = false
  let respond: () => void = () => {}
  services(server, (q) => {
    if (q.path !== '/api/audio/speak') return 404
    calls.push(String(q.body.text).trim())
    if (delayed)
      return new Promise((resolve) => {
        respond = () => resolve(clip)
      })
    return calls.length === 1 ? clip : 503
  })
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings')!)
    localStorage.setItem('hq.settings', JSON.stringify({ ...p, gatewaySpeech: true, recoverSpeech: true }))
  })
  await page.reload()
  await page.evaluate(() => {
    const data = document.documentElement.dataset
    data.output = 'headphones'
    data.played = '0'
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
      configurable: true,
      value: async () => [{ kind: 'audiooutput', deviceId: 'default', groupId: data.output }],
    })
    Object.defineProperty(window, 'Audio', {
      configurable: true,
      value: class {
        onended?: () => void
        play() {
          data.played = String(Number(data.played) + 1)
          queueMicrotask(() => this.onended?.())
          return Promise.resolve()
        }
        pause() {}
        removeAttribute() {}
      },
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: class {
        constructor(public text: string) {}
      },
    })
    Object.defineProperty(window.speechSynthesis, 'getVoices', {
      configurable: true,
      value: () => [{ voiceURI: 'Local', localService: true }],
    })
    Object.defineProperty(window.speechSynthesis, 'speak', {
      configurable: true,
      value: (utterance: any) => {
        data.spoken = utterance.text
        data.voice = utterance.voice.voiceURI
        utterance.onend?.()
      },
    })
  })
  const root = page.locator('html')
  const play = async () => {
    await page.locator('[data-mid="row:853"] .bubble').press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Read aloud' }).press('Enter')
  }
  await play()
  await expect(root).toHaveAttribute('data-spoken', 'Another sample! Last sample.')
  await expect(root).toHaveAttribute('data-voice', 'Local')
  expect(calls).toEqual(['A first sample.', 'Another sample!'])
  // The voice that failed is left alone for half an hour, so a reply doesn't wait for it again.
  await play()
  await expect(root).toHaveAttribute('data-spoken', text)
  expect(calls).toHaveLength(2)
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 31 * 60_000
  })
  delayed = true
  await play()
  await expect.poll(() => calls.length).toBe(3)
  await page.evaluate(() => {
    document.documentElement.dataset.output = 'speakers'
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
  await expect(page.getByRole('status')).toContainText('Audio output changed.')
  respond()
  await page.locator('[data-mid="row:853"] .bubble').press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Read aloud' })).toBeVisible()
  await expect(root).toHaveAttribute('data-played', '1')
  expect(calls).toHaveLength(3)
})
