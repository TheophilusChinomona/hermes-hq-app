import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'
import { widgetKey } from '../src/shared/tileWidgets'

test.skip(process.platform !== 'darwin', 'Requires Mac')
test.use({ withMacServices: true })

test('the Tasks widget shows a gateway’s list, ticks a task once through HQ, and opens tasks and New Task', async ({
  hq: { page, app, dir },
}) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate((_, origin) => {
      const state = Object.assign(globalThis, {
        studioAttempts: 1,
        patches: [] as unknown[],
        refuse: false,
        lose: false,
      })
      const previous = globalThis.fetch,
        path = '/api/plugins/hermes-hq-push/tasks'
      let rev = 1
      const tasks = [
        {
          id: 't_1',
          title: 'Review the exhibit labels',
          status: 'open',
          rev: 1,
          who: 'me',
          due: '2020-01-01',
        },
        { id: 't_2', title: 'Order linen paper', status: 'open', rev: 4, who: 'me', due: '2020-01-02' },
        { id: 't_3', title: 'Label the shelves', status: 'open', rev: 2, who: 'me', due: '2020-01-03' },
      ]
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || !url.pathname.startsWith(path)) return previous(input, init)
        if (url.pathname === path + '/settings') return Response.json({ enabled: true })
        if (init?.method === 'GET')
          return Response.json({
            rev,
            tasks,
            sections: [{ id: 'press', name: 'Press' }],
            fields: true,
            settings: { enabled: true },
          })
        const body = JSON.parse(String(init?.body)),
          task = tasks.find((row) => url.pathname === path + '/' + row.id)
        state.patches.push([task?.id, body])
        if (!task || state.refuse) return new Response(null, { status: 422 })
        rev++
        Object.assign(task, body, { rev: task.rev + 1 })
        if (state.lose) throw TypeError('fetch failed')
        return Response.json(task)
      }
    }, base)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Archive' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((window) => window !== page)!
    await jasper(remote)

    const folder = join(dir, 'widgets')
    const index = async () =>
      JSON.parse(await readFile(join(folder, 'tasks.json'), 'utf8').catch(() => '{"accounts":[]}'))
    const archive = async () =>
      (await index()).accounts.find((row: { name: string }) => row.name === 'Archive')
    await expect.poll(async () => (await archive())?.state, { timeout: 20000 }).toBe('live')
    const { key, views } = await archive()
    expect(views.map((row: { name: string }) => row.name)).toEqual(['Today', 'Upcoming', 'Inbox', 'Press'])
    expect((await index()).standard).toBe(key)
    const files = async () => (await readdir(join(folder, 'tasks'))).filter((name) => name.startsWith(key))
    expect(await files()).toEqual([])

    // The widget is placed. HQ writes the list at once.
    await mkdir(join(folder, 'tasks'), { recursive: true })
    await writeFile(join(folder, 'tasks', 'wanted.json'), JSON.stringify({ at: Date.now() / 1000 }))
    await expect.poll(async () => (await files()).length, { timeout: 15000 }).toBe(4)
    const today = async () =>
      JSON.parse(
        await readFile(join(folder, 'tasks', `${key}.${widgetKey('today')}.json`), 'utf8'),
      ).frames[0].sections.flatMap((part: { rows: { title: string }[] }) => part.rows.map((row) => row.title))
    expect(await today()).toEqual(['Review the exhibit labels', 'Order linen paper', 'Label the shelves'])

    const tick = (task: string, rev: number) =>
      writeFile(
        join(folder, 'ticks', `${key}.${task}.${rev}.json`),
        JSON.stringify({ at: Date.now() / 1000 }),
      )
    const patches = () => app.evaluate(() => (globalThis as unknown as { patches: unknown[] }).patches)
    await tick('t_1', 1)
    await expect.poll(today, { timeout: 15000 }).toEqual(['Order linen paper', 'Label the shelves'])
    expect(await readdir(join(folder, 'ticks'))).toEqual([])
    expect(await patches()).toEqual([['t_1', { rev: 1, status: 'done' }]])

    // One the gateway refuses comes back, and HQ says why.
    await app.evaluate(() => {
      ;(globalThis as unknown as { refuse: boolean }).refuse = true
    })
    await tick('t_2', 4)
    await expect(remote.getByText('Couldn’t save the change.')).toBeVisible({ timeout: 15000 })
    await expect.poll(() => readdir(join(folder, 'ticks'))).toEqual([])
    expect(await today()).toEqual(['Order linen paper', 'Label the shelves'])

    // The save arrives and its answer is lost. It is never sent again, and nothing is left waiting in Tasks.
    await app.evaluate(() => {
      Object.assign(globalThis, { refuse: false, lose: true })
    })
    await tick('t_3', 2)
    await expect.poll(async () => (await patches()).length, { timeout: 15000 }).toBe(3)
    await app.evaluate(() => {
      Object.assign(globalThis, { lose: false })
    })
    await remote.evaluate(() => window.dispatchEvent(new Event('hq.tasks.changed')))
    await expect.poll(() => readdir(join(folder, 'ticks')), { timeout: 15000 }).toEqual([])
    expect((await patches()).length).toBe(3)
    expect(
      await remote.evaluate(
        async () => (await window.hq.call('tasks', { profile: 'default' })).pendingEdits ?? [],
      ),
    ).toEqual([])

    const open = (url: string) =>
      app.evaluate(
        ({ app }, address) => app.emit('open-url', { preventDefault() {} } as Electron.Event, address),
        url,
      )
    await open(`hermes://widget/task?id=t_2&account=${key}`)
    await expect(remote.getByRole('textbox', { name: 'Task title' })).toHaveValue('Order linen paper')
    await open(`hermes://widget/new-task?account=${key}`)
    await expect(remote.getByRole('textbox', { name: 'Task title' })).toHaveValue('')
    await expect(remote.getByLabel('Notes')).toBeVisible()
    await expect(remote.getByRole('textbox', { name: 'Task title' })).toBeFocused()
    await remote.getByRole('textbox', { name: 'Task title' }).fill('Unsent idea')
    await open(`hermes://widget/new-task?account=${key}`)
    await expect(remote.getByRole('dialog')).toBeVisible()
  } finally {
    studio.gateway.close()
  }
})
