import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

type Disk = { files: Record<string, string>; log: string[]; hold: boolean; open?: () => void }
type Host = typeof globalThis & { studioAttempts: number; studioDisk: Disk }

// The gateway's own upload folder. It holds the last piece of a file back until the test lets it go.
async function uploadFolder(app: ElectronApplication) {
  await app.evaluate(({}, base) => {
    const state = globalThis as Host
    state.studioAttempts = 1
    const disk: Disk = (state.studioDisk = { files: {}, log: [], hold: false })
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== base || !url.pathname.startsWith('/api/files')) return next(input, init)
      if (
        new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access' ||
        url.searchParams.get('profile') !== 'jasper'
      )
        return new Response(null, { status: 403 })
      if (init?.method === 'DELETE') {
        const { path } = JSON.parse(String(init.body))
        disk.log.push('delete')
        for (const name of Object.keys(disk.files)) if (name.startsWith(path + '/')) delete disk.files[name]
        return Response.json({ ok: true })
      }
      if (url.pathname === '/api/files') return Response.json({ path: '/srv/hermes' })
      const reader = (init!.body as ReadableStream<Uint8Array>).getReader()
      const parts: Uint8Array[] = []
      disk.log.push('upload')
      for (;;) {
        if (init!.signal?.aborted) throw init!.signal.reason
        if (disk.hold && parts.length === 20)
          await new Promise<void>((resolve, reject) => {
            disk.open = resolve
            init!.signal?.addEventListener('abort', () => reject(init!.signal!.reason), { once: true })
          })
        const { value, done } = await reader.read()
        if (done) break
        parts.push(value)
      }
      const body = Buffer.concat(parts).toString('latin1')
      const path = /name="path"\r\n\r\n([^\r]+)/.exec(body)![1]
      disk.files[path] = String(body.length)
      return Response.json({ path })
    }
  }, base)
}
const disk = (app: ElectronApplication) =>
  app.evaluate(() => {
    const { files, log } = (globalThis as Host).studioDisk
    return { files: Object.keys(files).map((path) => path.split('/').at(-1)), log }
  })
const hold = (app: ElectronApplication, on: boolean) =>
  app.evaluate(({}, on) => {
    const { studioDisk } = globalThis as Host
    studioDisk.hold = on
    if (!on) studioDisk.open?.()
  }, on)

async function choose(app: ElectronApplication, page: Page, paths: string[]) {
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ filePaths, canceled: false })
  }, paths)
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Add files' }).click()
}

test('a file starts its way to another computer when it is attached, and nothing stays there when it is removed', async ({
  hq: { app, page, dir },
}, info) => {
  const studio = new Fixture()
  try {
    const answer = studio.answer.bind(studio)
    studio.answer = (profile, method, params) =>
      method === 'file.attach'
        ? { attached: true, uploaded: true, path: '/work/' + params.name, ref_text: '@file:' + params.name }
        : answer(profile, method, params)
    await installStudio(app, studio)
    await uploadFolder(app)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const plan = join(dir, 'plan.bin'),
      notes = join(dir, 'notes.txt')
    await writeFile(plan, Buffer.alloc(3 * 1024 * 1024, 7))
    await writeFile(notes, 'Bring both samples')
    const tray = remote.locator('.attachment-tray')
    const chip = (name: string) => tray.locator('.file-chip').filter({ hasText: name })
    const submits = () => studio.calls.filter((c) => c.method === 'prompt.submit')
    const input = remote.locator('#composer')

    // It is under way while the message is still being written, and the words stay put.
    await hold(app, true)
    await input.fill('Check this plan')
    await choose(app, remote, [plan, notes])
    await expect(chip('plan.bin').getByRole('status')).toHaveText(/^Uploading [1-9]\d?%$/)
    await expect(chip('notes.txt').getByRole('status')).toHaveText('Waiting')
    await remote.screenshot({ path: info.outputPath('upload-ahead.png'), scale: 'css' })
    await expect(input).toHaveValue('Check this plan')
    expect(submits()).toHaveLength(0)
    // Removed half-way: it stops, the next one goes, and nothing is left behind.
    await tray.getByRole('button', { name: 'Remove plan.bin' }).click()
    await hold(app, false)
    await expect(chip('plan.bin')).toHaveCount(0)
    await expect.poll(async () => (await disk(app)).files).toEqual(['notes.txt'])
    await expect.poll(async () => (await disk(app)).log.filter((line) => line === 'delete').length).toBe(1)
    await expect(chip('notes.txt').getByRole('status')).toHaveCount(0)
    await expect(input).toHaveValue('Check this plan')

    // A reload keeps the draft and the copy that is already there.
    await expect
      .poll(() =>
        remote.evaluate(async () =>
          (await window.hq.call('draftIndex', undefined)).flatMap((row) => row.labels.map((f) => f.name)),
        ),
      )
      .toEqual(['notes.txt'])
    await remote.reload()
    await expect(chip('notes.txt')).toBeVisible({ timeout: 30000 })
    expect((await disk(app)).log.filter((line) => line === 'upload')).toHaveLength(2)

    // The send names the copy instead of carrying the bytes, and the upload folder is empty again.
    await expect(remote.getByRole('button', { name: 'Send message' })).toBeEnabled()
    await remote.getByRole('button', { name: 'Send message' }).click()
    await expect.poll(() => submits().length).toBe(1)
    const attach = studio.calls.filter((c) => c.method === 'file.attach')
    expect(attach).toHaveLength(1)
    expect(attach[0].params.path).toMatch(/^\/srv\/hermes\/\.dispatch-attachments\/[\w-]{36}\/notes\.txt$/)
    expect(attach[0].params.data_url).toBeUndefined()
    await expect.poll(async () => (await disk(app)).files).toEqual([])
    await expect(tray).toHaveCount(0)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a file waiting in a linked chat travels too, and closing the chat clears it from that gateway', async ({
  hq: { app, page, dir },
}) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await uploadFolder(app)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await page.getByRole('button', { name: 'Create chat or group', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add Bots from gateways' }).click()
    const picker = page.getByRole('dialog', { name: 'Add Bots from gateways' })
    await picker.getByRole('searchbox').fill('Jasper')
    await picker.getByRole('switch', { name: /Jasper.*Studio/ }).click()
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page
      .getByRole('region', { name: 'Linked Bots' })
      .getByRole('button', { name: /Jasper/ })
      .click()
    const chat = page.getByRole('dialog', { name: /^Jasper · / })
    const plan = join(dir, 'plan.bin')
    await writeFile(plan, Buffer.alloc(3 * 1024 * 1024, 7))
    await hold(app, true)
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ filePaths: [path], canceled: false })
    }, plan)
    await chat.getByRole('button', { name: 'Attach files' }).click()
    const chip = chat.locator('.attachment-tray .file-chip')
    await expect(chip.getByRole('status')).toHaveText(/^Uploading [1-9]\d?%$/)
    await hold(app, false)
    await expect(chip.getByRole('status')).toHaveCount(0)
    expect((await disk(app)).files).toEqual(['plan.bin'])
    await page.keyboard.press('Escape')
    await expect(chat).toHaveCount(0)
    await expect.poll(async () => (await disk(app)).files).toEqual([])
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a read-only gateway gets no file from a draft until changes are allowed', async ({
  hq: { app, page, dir },
}) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await uploadFolder(app)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const plan = join(dir, 'plan.bin')
    await writeFile(plan, Buffer.alloc(3 * 1024 * 1024, 7))
    await hold(app, true)
    await choose(app, remote, [plan])
    await expect(remote.locator('.attachment-tray').getByRole('status')).toHaveText(/^Uploading [1-9]\d?%$/)
    const access = (enabled: boolean) =>
      remote.evaluate((enabled) => window.hq.call('gatewayReadOnly', { enabled }), enabled)
    expect(await access(true)).toBe(true)
    await hold(app, false)
    // The draft is saved again meanwhile, which also looks for files to send.
    await remote.reload()
    await expect(remote.locator('.attachment-tray .file-chip')).toBeVisible({ timeout: 30000 })
    await remote.waitForTimeout(500)
    expect(await disk(app)).toEqual({ files: [], log: ['upload'] })
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1
    })
    expect(await access(false)).toBe(false)
    await expect.poll(async () => (await disk(app)).files).toEqual(['plan.bin'])
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
