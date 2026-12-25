import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { catalog } from './support/model-catalog'

test.use({ withAgent: true })

test('a linked chat picks models, adds links and files, runs commands, reacts and is renamed in place', async ({
  hq,
}, info) => {
  const { app, dir, server } = hq
  catalog(server)
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const reply = answer(profile, method, params)
    if (method === 'commands.catalog')
      (reply as { pairs: string[][] }).pairs.push(
        ['/queue', 'Queue a message'],
        ['/compress', 'Compress this conversation context'],
      )
    // The model catalog keeps a revision of its own. A rewound chat follows the gateway's.
    const revision = server.sessionRevisions.get(params.session_id)
    if (method === 'session.resume' && revision) return { ...(reply as object), revision }
    return reply
  }
  const studio = await gateway(false)
  try {
    const last = server.threads.get('jasper-main')!.at(-1)!
    server.threads.set('jasper-outline', [
      { row_id: 1, role: 'user', text: 'Draft the outline' },
      { row_id: 2, role: 'assistant', text: 'Here is an outline.' },
    ])
    server.titles.set('jasper-outline', 'Book outline')
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 860))
    await win.dispose()
    await remote.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      localStorage.setItem(
        'hq.settings',
        JSON.stringify({
          ...prefs,
          appearance: { ...prefs.appearance, 'hqn.reactions': true },
          snippets: [{ id: 'a', title: 'Weekly note', text: 'Write the weekly note.' }],
        }),
      )
    })
    await remote.reload()
    await remote.getByRole('button', { name: 'Create chat or section', exact: true }).click()
    await remote.getByRole('menuitem', { name: 'Add Bots from gateways' }).click()
    const picker = remote.getByRole('dialog', { name: 'Add Bots from gateways' })
    await picker.getByRole('searchbox').fill('Jasper')
    await picker.getByRole('switch', { name: /Jasper.*Local Hermes/ }).click()
    await remote.getByRole('button', { name: 'Done', exact: true }).click()
    await remote
      .getByRole('region', { name: 'Linked Bots' })
      .getByRole('button', { name: /Jasper/ })
      .click()
    const chat = remote.getByRole('dialog', { name: /^Jasper · / })
    const input = chat.getByRole('textbox', { name: 'Message Jasper' })
    const plus = chat.getByRole('button', { name: 'Composer actions' })
    const item = (name: string | RegExp) => remote.getByRole('menuitem', { name })
    const submits = () => server.calls.filter((c) => c.method === 'prompt.submit')

    // Model, thinking and Fast change this chat only.
    await plus.click()
    await remote.screenshot({ path: info.outputPath('linked-plus.png'), scale: 'css' })
    await item(/^Model/).click()
    const model = remote.getByRole('dialog', { name: 'Model', exact: true })
    await expect(model.getByRole('button', { name: 'review', exact: true })).toBeVisible()
    await model.getByRole('button', { name: 'draft', exact: true }).click()
    await model.getByRole('button', { name: 'studio', exact: true }).click()
    await model.getByRole('radio', { name: 'High', exact: true }).click()
    await model.getByRole('switch', { name: 'Fast Mode' }).click()
    await remote.screenshot({ path: info.outputPath('linked-model.png'), scale: 'css' })
    await model.getByRole('button', { name: 'Apply changes' }).click()
    await expect(model).toHaveCount(0)
    expect(server.calls.find((c) => c.method === 'session.mutate')).toMatchObject({
      profile: 'jasper',
      params: { session_id: 'jasper-main', operation: 'reasoning', payload: { effort: 'high' } },
    })
    expect(server.calls.findLast((c) => c.method === 'config.set')?.params).toEqual({
      session_id: 'jasper-main',
      key: 'service_tier',
      value: 'fast',
    })

    // A link, a saved prompt and a pasted file wait with the draft.
    await plus.click()
    await item('Add link…').click()
    await remote.getByRole('textbox', { name: 'Web address' }).fill('https://example.com/inks')
    await remote.getByRole('button', { name: 'Attach', exact: true }).click()
    await plus.click()
    await item('Prompt library').click()
    await item(/^Weekly note/).click()
    await expect(input).toHaveValue('Write the weekly note.')
    await input.evaluate((el) => {
      const data = new DataTransfer()
      data.items.add(new File(['Oak'], 'oak.txt', { type: 'text/plain' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect(chat.locator('.attachment-tray')).toContainText('oak.txt')
    await expect(chat.locator('.attachment-tray')).toContainText('example.com/inks')
    const path = join(dir, 'proof.txt')
    await writeFile(path, 'Proof')
    const box = (await chat.boundingBox())!
    const session = await remote.context().newCDPSession(remote)
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const)
      await session.send('Input.dispatchDragEvent', {
        type,
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        data: { items: [], files: [path], dragOperationsMask: 1 },
      })
    await session.detach()
    await expect(chat.locator('.attachment-tray')).toContainText('proof.txt')
    await remote.screenshot({ path: info.outputPath('linked-draft.png'), scale: 'css' })
    await input.press('Enter')
    await expect.poll(() => submits().length).toBe(1)
    expect(submits()[0].params.text).toContain('@url:https://example.com/inks')
    expect(submits()[0].params.text).toMatch(/oak\.txt[\s\S]*proof\.txt/)
    await expect(chat.locator('.attachment-tray')).toHaveCount(0)
    await expect(
      chat.locator('.message.user').last().getByRole('button', { name: 'example.com/inks' }),
    ).toBeVisible()

    // Commands list, a report, and a skill sent to the Bot.
    await input.fill('/con')
    await expect(chat.getByRole('listbox', { name: 'Commands' })).toContainText('/context')
    await input.press('Tab')
    await expect(input).toHaveValue('/context ')
    await input.press('Enter')
    const output = remote.getByRole('dialog', { name: '/context' })
    await expect(output).toContainText('2,741 tokens in use.')
    await output.getByRole('button', { name: 'Done' }).click()
    await expect(input).toHaveValue('')
    await input.fill('/notes oak samples')
    await input.press('Enter')
    await expect.poll(() => submits().length).toBe(2)
    expect(submits()[1].params).toMatchObject({ session_id: 'jasper-main', text: '/notes oak samples' })
    expect(String(submits()[1].params.api_text)).toContain('Fixture expanded skill instructions.')
    await input.fill('/queue check the ash')
    await input.press('Enter')
    await expect.poll(() => submits().length).toBe(3)
    expect(submits()[2].params.text).toBe('check the ash')
    await expect(chat.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
    await input.fill('/model review')
    await input.press('Enter')
    await expect(model.getByRole('searchbox')).toHaveValue('review')
    await model.getByRole('button', { name: 'Cancel' }).click()
    await input.fill('/teleport')
    await input.press('Enter')
    await expect(chat.getByRole('alert')).toContainText('isn’t available')
    await expect(input).toHaveValue('/teleport')
    await input.fill('')

    // A tapback on the newest reply.
    await expect(chat.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
    await expect(chat.locator('.message.assistant').last()).toContainText('Received')
    const reply = chat.locator('.message.assistant').last()
    await reply.locator('.bubble').click({ button: 'right' })
    await item('React').click()
    await item(/Heart/).click()
    await expect(reply.getByRole('button', { name: /Remove reaction Heart/ })).toBeVisible()
    expect(server.calls.findLast((c) => c.method === 'message.react')?.params.session_id).toBe('jasper-main')

    // Reply goes out under a quote of the message.
    await reply.locator('.bubble').click({ button: 'right' })
    await item('Reply').click()
    await expect(chat.locator('.quote-preview')).toHaveText(/^Replying to Jasper Received/)
    await remote.screenshot({ path: info.outputPath('linked-reply.png'), scale: 'css' })
    await input.fill('Which one?')
    const before = submits().length
    await input.press('Enter')
    await expect.poll(() => submits().length).toBe(before + 1)
    expect(submits().at(-1)!.params.text).toMatch(/^> Received.*\n\nWhich one\?$/)
    await expect(chat.locator('.quote-preview')).toHaveCount(0)
    const answered = async (text: string) => {
      await expect(chat.locator('.message.user').last()).toContainText(text)
      await expect(chat.locator('.message').last()).toHaveClass(/assistant/)
      await expect(chat.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
    }
    await answered('Which one?')

    // /undo gives the last request back, /retry sends it again, and /compress shows its plan first.
    server.queueReceipts.clear() // The queued line has run by now.
    const ask = (name: string) => remote.getByRole('dialog', { name, exact: true })
    await input.fill('/undo')
    await input.press('Enter')
    await expect(ask('/undo')).toContainText('Which one?')
    await ask('/undo').getByRole('button', { name: 'Rewind and edit' }).click()
    await expect(input).toHaveValue(/^> Received.*\n\nWhich one\?$/)
    const rewinds = () =>
      server.calls.filter((c) => c.method === 'session.mutate' && c.params.operation === 'rewind')
    expect(rewinds()).toHaveLength(1)
    expect(rewinds()[0]).toMatchObject({ profile: 'jasper', params: { session_id: 'jasper-main' } })
    await expect(chat.locator('.message.user').filter({ hasText: 'Which one?' })).toHaveCount(0)
    await input.fill('/retry')
    await input.press('Enter')
    await ask('/retry').getByRole('button', { name: 'Rewind and retry' }).click()
    await expect.poll(() => submits().length).toBe(before + 2)
    expect(rewinds()).toHaveLength(2)
    expect(submits().at(-1)!.params.text).toBe('check the ash')
    await expect(input).toHaveValue('')
    await answered('check the ash')
    await input.fill('/compress inks')
    await input.press('Enter')
    await expect(ask('/compress inks')).toContainText('Summarize three messages')
    await remote.screenshot({ path: info.outputPath('linked-compress.png'), scale: 'css' })
    await ask('/compress inks').getByRole('button', { name: 'Confirm compression' }).click()
    await expect(ask('/compress')).toContainText('Hermes completed the compression request.')
    const compress = server.calls.filter(
      (c) => c.method === 'session.mutate' && c.params.operation === 'compress',
    )
    expect(compress.map((c) => c.params.payload)).toEqual([
      { preview: true, focus: 'inks' },
      { preview: false, focus: 'inks' },
    ])
    await ask('/compress').getByRole('button', { name: 'Done' }).click()
    await expect(input).toHaveValue('')

    // A side chat can be renamed.
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await remote.getByRole('button', { name: /Book outline/ }).click()
    await chat.getByRole('button', { name: 'Chat actions' }).click()
    await item('Rename chat').click()
    const rename = remote.getByRole('dialog', { name: 'Rename chat' })
    await rename.getByRole('textbox', { name: 'Chat title' }).fill('Book plan')
    await rename.getByRole('button', { name: 'Save' }).click()
    await expect(rename).toHaveCount(0)
    await expect(chat.locator('.chat-name')).toHaveText('Book plan')
    expect(server.titles.get('jasper-outline')).toBe('Book plan')
    await expect(hq.page.locator('#composer')).toHaveValue('')
    expect(last).toBeTruthy()
  } finally {
    studio.close()
  }
})
