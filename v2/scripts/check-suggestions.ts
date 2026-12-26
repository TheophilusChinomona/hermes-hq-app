import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import type { DesktopEvent } from '../src/shared/types'

// Real Hermes makes a suggestion only for a model that caches prompts and isn't on a local server.
// This spelling of 127.0.0.1 keeps the test provider on this computer without looking like one.
export const suggestionHost = '127.1'
export const suggestionUsage = { prompt_tokens_details: { cached_tokens: 40 } }
export const suggestedText = 'Ask when it opens on Sunday'
export const asksForSuggestion = (turn: string) => turn.includes('Predict the next message the user will type')

const delay = (ms: number) => new Promise((done) => setTimeout(done, ms))

export async function checkSuggestionEvent(events: DesktopEvent[]) {
  const chat = () => events.filter((e) => e.kind === 'chat')
  for (let i = 0; i < 200 && !chat().some((e) => e.type === 'prompt.suggestion'); i++) await delay(100)
  const offered = chat().find((e) => e.type === 'prompt.suggestion')
  assert(offered, 'Hermes made no suggestion after the second reply')
  assert.equal(offered.payload.text, suggestedText)
  assert.equal(offered.payload.turn_id, chat().findLast((e) => e.type === 'message.start')?.payload.turn_id)
  console.log('Verified a suggestion from Hermes for the turn that just finished.')
}

export async function checkSuggestionWindow(page: Page, requests: () => number) {
  const box = page.locator('#composer')
  const ghost = page.locator('.prompt-suggestion')
  const ask = async (text: string, replies: number) => {
    await box.fill(text)
    await box.press('Enter')
    await page.locator('.message.assistant').nth(replies - 1).waitFor()
    await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
  }
  const before = requests()
  await ask('Is the reading room open?', 3)
  for (let i = 0; i < 100 && requests() === before; i++) await delay(100)
  assert(requests() > before, 'Hermes was not asked for a suggestion')
  await delay(500)
  assert.equal(await ghost.count(), 0, 'A suggestion showed while the switch was off')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('combobox').fill('Suggest next message')
  await page.getByRole('combobox').press('Enter')
  await page.getByRole('switch', { name: 'Suggest next message' }).click()
  await page.keyboard.press('Escape')
  await ghost.getByText(suggestedText).waitFor()
  await ask('And the garden?', 4)
  await ghost.getByText(suggestedText).waitFor()
  await box.press('Tab')
  assert.equal(await box.inputValue(), suggestedText)
  assert.equal(await page.locator('.message.user').count(), 4)
  await box.press('Enter')
  await page.locator('.message.user').nth(4).waitFor()
  console.log('Verified the suggestion in the message box, off by default, and sent only on Return.')
}
