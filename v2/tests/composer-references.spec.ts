import { git } from './support/platform'
import { test, expect, jasper, isolateTestPointer } from './support/fixture'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import type { Fixture } from './support/fixture'

test.use({ withAgent: true })
const sent = (server: Fixture) => server.calls.filter((item) => item.method === 'prompt.submit')

function session(server: Fixture, dir: string, complete: (word: string) => unknown) {
  const original = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'complete.path') {
      if (profile !== 'jasper' || params.session_id !== 'jasper-main' || Object.keys(params).length !== 2)
        throw Error('Wrong scope')
      return complete(params.word)
    }
    const result = original(profile, method, params)
    if (method === 'session.resume' && profile === 'jasper')
      Object.assign((result as { info: object }).info, { cwd: dir })
    return result
  }
}

test('the caret picker keeps Bot mentions, hides dotfiles and offers paths and links without sending during edits', async ({
  hq: { server, app, page, dir, resize },
}, info) => {
  const root = join(dir, 'Rehearsals')
  await mkdir(join(root, 'folder'), { recursive: true })
  await writeFile(join(root, 'folder', 'My notes.txt'), 'Private reference body')
  await writeFile(join(root, '.draft'), 'Draft')
  let late: ((value: unknown) => void) | undefined
  session(server, root, (word) => {
    if (word === '@file:late')
      return new Promise((resolve) => {
        late = resolve
      })
    if (word === '@file:missing') return { items: [] }
    if (word === '@file:retry') throw Error('Offline')
    return {
      items: ['@file:.draft', '@file:folder/My notes.txt', '@folder:folder/', '@file:../secret'].map(
        (text) => ({ text }),
      ),
    }
  })
  await isolateTestPointer(app, page)
  await jasper(page)
  await resize(520, 500)
  const box = page.locator('#composer')
  const list = page.getByRole('listbox', { name: 'Bots and references' })
  const option = (name: RegExp) => list.getByRole('option', { name }).first()
  const chip = page.locator('.attachment-tray')
  await box.fill('@url:')
  await expect(list).toContainText('Type or paste a web address')
  await box.press('Enter')
  await expect(box).toHaveValue('@url:')
  await box.press('Tab')
  await expect(box).not.toBeFocused()
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  await box.fill('@')
  await expect(option(/@folder:/)).toBeVisible()
  await expect(option(/@hermes|@default/)).toBeAttached()
  await box.press('Escape')
  await expect(list).toHaveCount(0)
  await box.fill('@fi')
  await box.press('Tab')
  await expect(box).toHaveValue('@file:')
  await expect(option(/My notes/)).toBeVisible()
  await expect(list).not.toContainText('.draft')
  await expect(list).not.toContainText('secret')
  await box.fill('@file:late')
  await expect.poll(() => !!late).toBe(true)
  await box.fill('@file:missing')
  await expect(list).toContainText('No matches')
  late!({ items: [{ text: '@file:late.txt' }] })
  await box.fill('@file:retry')
  await expect(option(/Retry/)).toBeVisible()
  await expect(list).not.toContainText('late.txt')
  await box.fill('@file:.')
  await expect(option(/\.draft/)).toBeVisible()
  const text = '🪁 With @file:folder/My today'
  await box.fill(text)
  await box.evaluate(
    (el: HTMLTextAreaElement, at: number) => el.setSelectionRange(at, at),
    text.indexOf(' today'),
  )
  await expect(option(/My notes/)).toBeVisible()
  await page.screenshot({ path: info.outputPath('mentions-dark.png') })
  await box.press('Enter')
  await expect(box).toHaveValue('🪁 With today')
  await expect.poll(() => box.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe('🪁 With'.length)
  await expect(chip).toContainText('My notes.txt')
  await page.getByRole('button', { name: 'Review My notes.txt' }).click()
  await expect(page.getByRole('dialog')).toContainText('folder/My notes.txt')
  await page.keyboard.press('Escape')
  await box.fill('Check @folder:')
  await option(/Attach folder/).click()
  await expect(chip).toContainText('folder')
  await box.fill('Check @url:https://example.org/post')
  await expect(option(/Attach link/)).toBeVisible()
  await box.press('Tab')
  await expect(chip).toContainText('example.org/post')
  await box.fill('Keep @url:https://user:pw@example.org/private')
  await expect(list).toContainText('without a username')
  await box.press('Enter')
  await expect(chip.locator('.draft-link')).toHaveCount(1)
  await box.fill('Check Friday')
  expect(sent(server)).toHaveLength(0)
  expect(server.calls.some((c) => c.method === 'file.attach')).toBe(false)
  await expect
    .poll(() => page.evaluate(() => window.hq.call('draftIndex', undefined)))
    .toMatchObject([
      { labels: [{ name: 'My notes.txt' }, { name: 'folder' }], links: ['https://example.org/post'] },
    ])
  await page.reload()
  await expect(chip).toContainText('My notes.txt')
  await expect(box).toHaveValue('Check Friday')
  await page.getByRole('button', { name: 'Remove folder', exact: true }).click()
  await box.press('Enter')
  await expect.poll(() => sent(server).length).toBe(1)
  expect(sent(server)[0].params.text).toBe(
    '@url:https://example.org/post\n\nCheck Friday\n@file:"folder/My notes.txt"',
  )
  expect(await page.locator('body').innerText()).not.toContain('Private reference body')
})

test('a lost folder grant can be replaced and the old answer cannot edit the active draft', async ({
  hq: { server, page, app, dir },
}) => {
  const root = join(dir, 'Folder')
  await mkdir(root)
  await writeFile(join(root, 'Friday.md'), 'Friday')
  await app.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({ filePaths: [root], canceled: false })
  }, root)
  await jasper(page)
  const box = page.locator('#composer')
  const list = page.getByRole('listbox', { name: 'Bots and references' })
  await box.fill('Read @file:')
  await list.getByRole('option', { name: /Choose folder/ }).click()
  await expect(list).toContainText('Friday.md')
  await page.evaluate(() => window.hq.call('folderOpen', { profile: 'jasper', sid: 'jasper-main' }))
  await box.fill('Read @file:Fr')
  await expect(list).toContainText('Choose the folder again')
  await list.getByRole('option', { name: /Change folder/ }).click()
  await list.getByRole('option', { name: /Friday.md/ }).click()
  await expect(page.locator('.attachment-tray')).toContainText('Friday.md')
  await expect(box).toHaveValue('Read ')
  expect(sent(server)).toHaveLength(0)
})

test('cancel, review, stale selection, removal and encrypted restore protect staged and unstaged changes', async ({
  hq: { server, page, app, dir, resize },
}, info) => {
  const root = join(dir, 'Studio')
  await mkdir(root)
  const run = (...args: string[]) => execFileSync(git, args, { cwd: root })
  run('init', '-q')
  await writeFile(join(root, 'brief.txt'), 'For staging only\n')
  run('add', '.')
  await writeFile(join(root, 'brief.txt'), 'Now in progress @file:sample @diff\n')
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, root)
  await isolateTestPointer(app, page)
  await jasper(page)
  await resize(520, 500)
  const box = page.locator('#composer')
  const review = page.getByRole('dialog', { name: 'Review reference' })
  const attach = review.getByRole('button', { name: 'Attach changes' })
  const tray = page.locator('.attachment-tray')
  await box.fill('Review this @staged')
  await box.press('Enter')
  await expect(review).toContainText('+For staging only')
  await expect(review).not.toContainText('Now in progress')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.screenshot({ path: info.outputPath('review-staged-light.png') })
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('Review this @staged')
  await expect(tray).toHaveCount(0)
  await box.press('Enter')
  await expect(attach).toBeEnabled()
  await attach.press('Enter')
  await expect(tray).toContainText('Staged changes')
  await box.fill('Review this @diff')
  await box.press('Enter')
  await expect(review).toContainText('+Now in progress @file:sample @diff')
  await attach.click()
  await expect(tray).toContainText('Unstaged changes')
  await box.fill('Review this')
  await expect
    .poll(() => page.evaluate(() => window.hq.call('draftIndex', undefined)))
    .toMatchObject([
      { labels: [{ mime: 'application/x-hq-reference' }, { mime: 'application/x-hq-reference' }] },
    ])
  expect((await readFile(join(dir, 'draft-attachments.bin'))).includes('Now in progress')).toBe(false)
  await page.reload()
  await expect(tray).toContainText('Unstaged changes')
  await writeFile(join(root, 'brief.txt'), 'Changed again\n')
  await box.press('Enter')
  await expect(page.getByText(/This reference changed/)).toBeVisible()
  await expect(box).toHaveValue('Review this')
  expect(sent(server)).toHaveLength(0)
  await page.getByRole('button', { name: /^Remove Unstaged changes/ }).click()
  await box.press('Enter')
  await expect.poll(() => sent(server).length).toBe(1)
  const payload = sent(server)[0].params
  expect(payload.text).toBe('Review this\n[Staged changes · Studio]')
  expect(payload.api_text).toContain('+For staging only')
  expect(payload.api_text).not.toMatch(/Changed again|Now in progress/)
  await expect(page.locator('.message.user').last()).toContainText('Review this')
  await page.reload()
  await expect(page.locator('.message.user').last()).toContainText('Review this')
  expect(
    await page.evaluate(async () =>
      JSON.stringify([document.body.innerText, localStorage, await window.hq.call('recentChats', undefined)]),
    ),
  ).not.toContain('For staging only')
})

test('dismissing a slow file selection and typing the same query cannot revive the old grant', async ({
  hq: { server, page, dir },
}) => {
  const root = join(dir, 'Studio')
  await mkdir(root)
  await writeFile(join(root, 'Friday.md'), 'Selected document')
  let release: (() => void) | undefined
  let delayed = true
  const files = { items: [{ text: '@file:Friday.md' }] }
  session(server, root, (word) => {
    if (word === '@file:Friday.md' && delayed) {
      delayed = false
      return new Promise((resolve) => {
        release = () => resolve(files)
      })
    }
    return files
  })
  await jasper(page)
  const box = page.locator('#composer')
  const list = page.getByRole('listbox', { name: 'Bots and references' })
  const choice = list.getByRole('option', { name: /Friday\.md/ })
  await box.fill('Read @file:Fri')
  await choice.click()
  await expect.poll(() => !!release).toBe(true)
  await box.press('Escape')
  await expect(list).toHaveCount(0)
  await box.fill('Draft')
  await box.fill('Read @file:Fri')
  await expect(choice).toBeEnabled()
  release!()
  await box.fill('Read @file:Friday')
  await expect(choice).toBeEnabled()
  await expect(page.locator('.attachment-tray')).toHaveCount(0)
  await choice.click()
  await expect(page.locator('.attachment-tray')).toContainText('Friday.md')
  await expect(page.getByRole('button', { name: 'Remove Friday.md' })).toHaveCount(1)
  expect(sent(server)).toHaveLength(0)
})
