import { readFile } from 'node:fs/promises'
import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { studioSave, toolbox } from './support/open-claw-ui'
test('Questions, private caretaker replies and transcript exports stay in the active OpenClaw gateway', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(50000)
  const studio = await gateway(false)
  const secret = 'green-ink-raw-value'
  try {
    const record = {
      id: 'q1',
      agentId: 'main',
      questions: [
        {
          questionId: 'page',
          question: 'Page format',
          options: [
            { label: 'A4', value: 'a4' },
            { label: 'Letter', value: 'letter' },
          ],
        },
        { questionId: 'inks', question: 'Inks', answerFormat: 'lines' },
      ],
    }
    let pending = true
    Object.assign(studio.methods, {
      'question.list': () => ({ questions: pending ? [record] : [] }),
      'question.get': () => ({ question: record }),
      'question.resolve': () => {
        pending = false
        return { ok: true }
      },
      'openclaw.chat': ({ message }: { message?: string }) =>
        message
          ? { reply: 'Reply received ' + message }
          : { sessionTitle: 'Connect printer', reply: 'Add an access key.', sensitive: true },
      'transcripts.status': () => ({ providers: [{ providerId: 'studio', availability: 'ready' }] }),
      'transcripts.list': () => ({
        sessions: [{ selector: 'talk', title: 'Studio review', participants: ['Taylor'] }],
      }),
      'transcripts.get': () => ({ utterances: [{ speakerId: 'Taylor', text: 'Try the other print.' }] }),
      'transcripts.export': () => ({
        filename: 'Studio review.md',
        data: Buffer.from('## Studio review').toString('base64'),
      }),
      'logbook.status': () => ({ today: '2026-12-10', captureEnabled: true, nodeName: 'Studio' }),
      'logbook.timeline': () => ({ cards: [{ title: 'Preparing a proof', summary: 'Printing a draft' }] }),
    })
    const saved = info.outputPath('transcript.md')
    const page = await openStudio(hq, studio, true)
    await studioSave(hq.app, page, saved)
    const { item, click, open, view, apply } = toolbox(page)
    await open('OpenClaw Questions')
    await item('Page format').click()
    await click('Submit answers')
    await page.getByLabel('Page format', { exact: true }).selectOption({ label: 'A4' })
    await page.getByLabel('Inks', { exact: true }).fill('Blue\nBlack')
    await click('Review changes')
    await page.screenshot({ path: info.outputPath('answers.png') })
    await click('Submit answers')
    await expect(item('No questions waiting')).toBeVisible()
    expect(studio.calls.find((c) => c.method === 'question.resolve')?.params).toEqual({
      id: 'q1',
      answers: { answers: { page: ['a4'], inks: ['Blue', 'Black'] } },
    })
    await view('custodian')
    await apply('New session')
    await click('Send message')
    const input = page.getByLabel('Private reply', { exact: true })
    await expect(input).toHaveAttribute('type', 'password')
    await input.fill(secret)
    await click('Review changes')
    await expect(page.locator('body')).not.toContainText(secret)
    await click('Send message')
    await expect(page.getByText('Sensitive reply sent')).toBeVisible()
    await expect(page.locator('body')).not.toContainText(secret)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await view('meetings')
    await item('Studio review').click()
    await expect(page.getByText('Try the other print.')).toBeVisible()
    await page.screenshot({ path: info.outputPath('reader.png') })
    await click('Export transcript')
    await click('Review changes')
    await click('Export transcript')
    await expect(page.getByText('File saved.')).toBeVisible()
    expect(await readFile(saved, 'utf8')).toBe('## Studio review')
    await view('logbook')
    await item('Thursday, December 10').click()
    await expect(item('Preparing a proof')).toBeVisible()
    await view('custodian')
    await expect(item('Connect printer')).toBeVisible()
    expect(studio.calls.filter((c) => c.method === 'chat.send')).toHaveLength(0)
  } finally {
    studio.close()
  }
})
