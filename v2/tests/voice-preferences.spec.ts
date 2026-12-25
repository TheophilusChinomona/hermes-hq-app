import type { Page } from '@playwright/test'
import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'

async function voiceSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Voice & microphone', exact: true }).press('Enter')
  return panel
}
test('microphone mode, memo rate and voice engine defaults keep a per-Bot exception and a draft intact', async ({
  hq: { page, resize },
}, testInfo) => {
  await jasper(page)
  await page.locator('#composer').fill('Keep the caption')
  const panel = await voiceSettings(page)
  const control = (name: string) => panel.getByLabel(name, { exact: true })
  await control('Microphone button').selectOption('memo')
  await control('Default voice engine').selectOption('gpt-live')
  await control('Voice chat engine').selectOption('elevenlabs-live')
  await expect(control('Voice chat engine')).toHaveValue('elevenlabs-live')
  await control('Short acknowledgement').press('Space')
  await control('Voice chat engine').selectOption('standard')
  await control('Memo playback speed').selectOption('1.5')
  await resize(520, 500)
  await control('Read replies aloud').scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('speaking.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Record voice memo', exact: true }).press('Enter')
  await expect(page.getByRole('dialog', { name: 'Voice memo' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep the caption')
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await expect(page.getByRole('menuitem', { name: 'Start voice input', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await resize(1440, 900)
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await voiceSettings(page)
  await expect(control('Short acknowledgement')).toHaveAttribute('aria-checked', 'false')
  await expect(control('Memo playback speed')).toHaveValue('1.5')
  await expect(control('Voice chat engine')).toHaveValue('standard')
  await page.keyboard.press('Escape')
  await page.getByTitle('Atlas', { exact: true }).click()
  await voiceSettings(page)
  await expect(control('Default voice engine')).toHaveValue('gpt-live')
  await expect(control('Voice chat engine')).toHaveValue('')
  await expect(control('Microphone button')).toHaveValue('memo')
  await page.keyboard.press('Escape')
  await jasper(page)
  await expect(page.locator('#composer')).toHaveValue('Keep the caption')
})

test('automatic speech reads only new replies on screen, carries on behind another app, skips duplicates and ends on Stop, send or chat change', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const transfers: string[] = []
  services(server, (q) => {
    if (q.path === '/api/audio/speak') transfers.push(q.path)
    return 404
  })
  const panel = await voiceSettings(page)
  await panel.getByLabel('Read replies aloud', { exact: true }).press('Space')
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    const data = document.documentElement.dataset
    data.spoken = '[]'
    data.playing = 'false'
    document.hasFocus = () => data.away !== 'true'
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      configurable: true,
      value: class {
        constructor(public text: string) {}
      },
    })
    Object.defineProperties(window.speechSynthesis, {
      speaking: { configurable: true, get: () => data.playing === 'true' },
      getVoices: {
        configurable: true,
        value: () => [
          { voiceURI: 'Remote', localService: false },
          { voiceURI: 'Local', localService: true },
        ],
      },
      speak: {
        configurable: true,
        value: (item: SpeechSynthesisUtterance) => {
          data.playing = 'true'
          data.spoken = JSON.stringify([...JSON.parse(data.spoken!), [item.text, item.voice?.voiceURI]])
        },
      },
      cancel: {
        configurable: true,
        value: () => {
          data.playing = 'false'
        },
      },
    })
  })
  const say = (id: string, text: string) => {
    server.send('jasper', 'jasper-main', 'message.start', {}, id)
    server.send('jasper', 'jasper-main', 'message.delta', { text }, id)
    server.send('jasper', 'jasper-main', 'message.complete', { text, status: 'completed' }, id)
  }
  const spoken = () => page.evaluate(() => JSON.parse(document.documentElement.dataset.spoken!))
  const root = page.locator('html')
  say('one', 'First sample')
  await expect.poll(spoken).toEqual([['First sample', 'Local']])
  await expect(root).toHaveAttribute('data-playing', 'true')
  await page.getByRole('button', { name: 'Stop reading reply', exact: true }).click()
  await expect(root).toHaveAttribute('data-playing', 'false')
  server.send(
    'jasper',
    'jasper-main',
    'message.complete',
    { text: 'First sample', status: 'completed' },
    'one',
  )
  say('two', 'Second sample')
  await expect.poll(spoken).toEqual([
    ['First sample', 'Local'],
    ['Second sample', 'Local'],
  ])
  await page.evaluate(() => {
    document.documentElement.dataset.away = 'true'
    window.dispatchEvent(new Event('blur'))
  })
  await expect(root).toHaveAttribute('data-playing', 'true')
  // One reply is read at a time, and only the newest waits.
  say('three', 'Passed over')
  say('three-b', 'Read behind another app')
  await expect(page.getByRole('log',{name:'Messages'}).getByText('Read behind another app', { exact: true })).toBeVisible()
  expect(await spoken()).toHaveLength(2)
  await page.getByRole('button', { name: 'Stop reading reply', exact: true }).click()
  await expect.poll(spoken).toEqual([
    ['First sample', 'Local'],
    ['Second sample', 'Local'],
    ['Read behind another app', 'Local'],
  ])
  // The sample gateway leaves a held message unanswered, so no reply to it can be read here.
  await page.locator('#composer').fill('Thanks, hold on')
  await page.locator('#composer').press('Enter')
  await expect(root).toHaveAttribute('data-playing', 'false')
  await expect.poll(async () => (await spoken()).length).toBe(3)
  await page.evaluate(() => {
    document.documentElement.dataset.away = 'false'
  })
  say('four', 'Return to this chat')
  await expect.poll(spoken).toEqual([
    ['First sample', 'Local'],
    ['Second sample', 'Local'],
    ['Read behind another app', 'Local'],
    ['Return to this chat', 'Local'],
  ])
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(root).toHaveAttribute('data-playing', 'false')
  expect(transfers).toEqual([])
})
