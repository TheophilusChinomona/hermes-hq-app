import { deflateSync } from 'node:zlib'
import { expect, jasper, test, type Fixture } from './support/fixture'

type Call = (event: unknown, key: string, payload: unknown) => unknown
const now = () => Date.now() / 1000
const rows = (server: Fixture) => server.threads.get('jasper-main')!
const tool = (name: string, args: object, row_id: number) => ({
  role: 'tool',
  name,
  args,
  row_id,
  tool_call_id: 'read-' + row_id,
  text: '{"ok":true}',
  timestamp: now(),
})
const sent = (server: Fixture) =>
  server.calls.filter((call) => call.method === 'prompt.submit').map((call) => String(call.params.text))

test('a folded result can be copied, heard and shared from its own menu', async ({
  hq: { app, page, server },
}, info) => {
  await app.evaluate(({ ShareMenu }) => {
    const seen = globalThis as typeof globalThis & { shared: number }
    seen.shared = 0
    if (ShareMenu?.prototype)
      ShareMenu.prototype.popup = function () {
        seen.shared++
      }
  })
  server.threads.set('jasper-main', [
    { role: 'user', text: 'How did it go?', row_id: 10, timestamp: now() - 60 },
    {
      role: 'user',
      text: '[Cron delivery: Daily]\nOak is up two percent. [Prices](https://example.com/prices)',
      row_id: 11,
      timestamp: now() - 50,
    },
    { role: 'assistant', text: 'All done.', row_id: 12, timestamp: now() - 40 },
  ])
  await page.getByTitle('Jasper', { exact: true }).click()
  const row = page.locator('.chat .chat-update').first()
  await expect(row).toBeVisible()
  await row.locator('summary').click({ button: 'right' })
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
  await expect(page.getByRole('menuitem')).toHaveText(
    process.platform === 'darwin' ? ['Copy', 'Read aloud', 'Share…'] : ['Copy', 'Read aloud'],
  )
  await page.screenshot({ path: info.outputPath('update-menu.png') })
  await item('Copy').click()
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toContain('Oak is up two percent.')
  if (process.platform === 'darwin') {
    await row.locator('summary').press('Shift+F10')
    await item('Share…').click()
    await expect
      .poll(() => app.evaluate(() => (globalThis as typeof globalThis & { shared: number }).shared))
      .toBe(1)
  }
  if ((await row.getAttribute('open')) === null) await row.locator('summary').click()
  await row.getByRole('link', { name: 'Prices' }).click({ button: 'right' })
  await expect(item('Copy Link')).toBeVisible()
})

test('a suggestion is sent when the message box is empty, and joins a message that is started', async ({
  hq: { page, server },
}) => {
  rows(server).push(
    tool(
      'show_flights',
      {
        flights: [
          {
            airline: 'Demo Air',
            from: 'ELM',
            to: 'OAK',
            depart_time: '08:15',
            price: 245,
            currency: 'USD',
            url: 'https://example.com/a',
          },
        ],
        follow_ups: ['Later flights', 'Cheaper days'],
      },
      951,
    ),
  )
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('And a window seat')
  await page.getByRole('button', { name: 'Cheaper days', exact: true }).click()
  await expect(draft).toHaveValue('And a window seat\nCheaper days')
  expect(sent(server)).toHaveLength(0)
  await draft.fill('')
  await page.getByRole('button', { name: 'Later flights', exact: true }).dblclick()
  await expect.poll(() => sent(server).length).toBe(1)
  expect(sent(server)[0]).toContain('Later flights')
  await expect(draft).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Cheaper days', exact: true })).toHaveCount(0)
})

/** A plain picture in place of Apple's map, which a test never asks for. */
function plain(width: number, height: number) {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 200)])
  const part = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    let crc = ~0
    for (const byte of body) {
      crc ^= byte
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    const [size, end] = [Buffer.alloc(4), Buffer.alloc(4)]
    size.writeUInt32BE(data.length)
    end.writeUInt32BE(~crc >>> 0)
    return Buffer.concat([size, body, end])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return (
    'data:image/png;base64,' +
    Buffer.concat([
      Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
      part('IHDR', head),
      part('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
      part('IEND', Buffer.alloc(0)),
    ]).toString('base64')
  )
}

test('a stay’s page has a map to move and zoom, its address to copy, and its facts in order', async ({
  hq: { app, page, server },
}, info) => {
  await app.evaluate(
    ({ ipcMain }, picture) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Call> })._invokeHandlers
      const real = handlers.get('hq:call')!
      const asked: unknown[] = []
      Object.assign(globalThis, { asked, offline: false })
      handlers.set('hq:call', (event, key, payload) => {
        if (key !== 'placePicture') return real(event, key, payload)
        asked.push(payload)
        return (globalThis as unknown as { offline: boolean }).offline ? undefined : picture
      })
    },
    plain(20, 10),
  )
  const asked = () =>
    app.evaluate(() => (globalThis as unknown as { asked: { x: number; y: number; per: number }[] }).asked)
  const stay = { price: 180, currency: 'USD', latitude: 41.5, longitude: -87.3, url: 'https://example.com/a' }
  rows(server).push(
    tool(
      'show_hotels',
      {
        location: 'Oak City',
        hotels: [
          {
            ...stay,
            name: 'Harbor House',
            address: '1 Example Road',
            rating: 4.4,
            why: ['By the water'],
            caution: ['Loud street'],
            cancellation: 'Free cancellation until May 5',
          },
          ...[
            'Reed Inn',
            'Pond Lodge',
            'Elm Rooms',
            'Oak Hall',
            'Pine Court',
            'Fern House',
            'Moss Inn',
            'Birch Hall',
          ].map((name, i) => ({ ...stay, name, url: 'https://example.com/' + i })),
        ],
      },
      951,
    ),
  )
  await jasper(page)
  const list = page.locator('.offer-list')
  await expect(list).toContainText('Oak City')
  await expect(list.locator('.offer-row')).toHaveCount(5)
  await list.getByRole('button', { name: '4 more' }).click()
  await expect(list.locator('.offer-row')).toHaveCount(9)
  await list.getByRole('button', { name: 'Show Less' }).click()
  await expect(list.locator('.offer-row').first()).toContainText('4.4/5 · Free cancellation')
  expect(await asked()).toHaveLength(0)
  await list.locator('.offer-row').first().click()
  const sheet = page.getByRole('dialog', { name: 'Harbor House' })
  const map = sheet.getByRole('group', { name: 'Map of Harbor House' })
  // Apple draws the map on a Mac and HQ draws it on Windows. Other computers leave it out.
  if (!['darwin', 'win32'].includes(process.platform)) {
    await expect(sheet.locator('.offer-part h4')).toHaveText(['Why It Fits', 'Things to Note', 'Details'])
    return expect(map).toHaveCount(0)
  }
  await expect(map.locator('img')).toBeVisible()
  await expect(map.getByText('© OpenStreetMap contributors')).toHaveCount(process.platform === 'win32' ? 1 : 0)
  await expect(sheet.locator('.offer-part h4')).toHaveText(['Why It Fits', 'Things to Note', 'Details'])
  await page.screenshot({ path: info.outputPath('stay.png') })
  const [start] = await asked()
  expect(start.x).toBeCloseTo((180 - 87.3) / 360, 6)
  await map.getByRole('button', { name: 'Zoom In' }).click()
  await expect.poll(async () => (await asked()).at(-1)!.per / start.per).toBeCloseTo(0.5, 6)
  const box = (await map.boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 160, box.y + 70, { steps: 4 })
  await page.mouse.up()
  await expect
    .poll(async () => {
      const last = (await asked()).at(-1)!
      return [last.x < start.x, last.y > start.y]
    })
    .toEqual([true, true])
  await map.getByRole('button', { name: 'Recenter' }).click()
  await expect
    .poll(async () => {
      const last = (await asked()).at(-1)!
      return [last.x, last.y, last.per]
    })
    .toEqual([start.x, start.y, start.per])
  await app.evaluate(() => {
    Object.assign(globalThis, { offline: true })
  })
  await map.getByRole('button', { name: 'Zoom Out' }).click()
  await expect(map.getByRole('status')).toContainText('Couldn’t load the map.')
  await app.evaluate(() => {
    Object.assign(globalThis, { offline: false })
  })
  await map.getByRole('button', { name: 'Try again' }).click()
  await expect(map.getByRole('status')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Copy Address' }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe('1 Example Road')
})

test('questions, alerts and drafts carry the logo of their app', async ({ hq: { page, server } }, info) => {
  rows(server).push(
    tool('draft_message', { app: 'Slack', to: '#paper', body: 'The proof is ready.' }, 951),
    tool('ask_to_act', { app: 'GitHub', question: 'Merge the change?', choices: ['Yes', 'No'] }, 952),
    tool(
      'notify_message',
      { app: 'Email', from: 'jordan@gmail.com', where: 'Inbox', body: 'Samples are here' },
      953,
    ),
    tool('ask_to_act', { app: 'Paper Shop', question: 'Reorder?', choices: ['Yes', 'No'] }, 954),
  )
  await jasper(page)
  const cards = page.locator('.chat .result-card')
  await expect(cards).toHaveCount(4)
  await expect(cards.locator('header .brand')).toHaveCount(3)
  await expect(cards.last().locator('header .brand')).toHaveCount(0)
  await cards.nth(1).scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('brands.png') })
})

test('a link in an expanded table opens from its cell', async ({ hq: { app, page, server } }, info) => {
  await app.evaluate(({ shell }) => {
    const seen = globalThis as typeof globalThis & { opened: string[] }
    seen.opened = []
    shell.openExternal = async (url) => void seen.opened.push(url)
  })
  const opened = () => app.evaluate(() => (globalThis as typeof globalThis & { opened: string[] }).opened)
  const last = rows(server).at(-1)!
  last.text = last.content =
    '| Board | Page |\n|---|---|\n| Oak | [Guide](https://example.com/oak) |\n| Elm | [One](https://example.com/1) and [two](https://example.com/2) |\n| Pine | none |'
  await jasper(page)
  await page.getByRole('button', { name: 'Expand table' }).click()
  const table = page.locator('.chat-table')
  await table.getByRole('button', { name: 'Row 1, Page: Guide' }).click()
  await page.screenshot({ path: info.outputPath('table.png') })
  await table.getByRole('button', { name: 'Open Link' }).click()
  await expect.poll(opened).toEqual(['https://example.com/oak'])
  await table.getByRole('button', { name: /^Row 2, Page/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open Link' }).press('Enter')
  await page.getByRole('menuitem', { name: 'two', exact: true }).click()
  await expect.poll(opened).toEqual(['https://example.com/oak', 'https://example.com/2'])
  await table.getByRole('button', { name: 'Row 3, Page: none' }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Open Link' })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Copy cell' })).toBeVisible()
  await page.keyboard.press('Escape')
  // Beside the chat, the page needs the table out of its way.
  await page.evaluate(() =>
    localStorage.setItem(
      'hq.settings',
      JSON.stringify({ ...JSON.parse(localStorage.getItem('hq.settings') || '{}'), openLinksIn: 'chat' }),
    ),
  )
  await page.reload()
  await page.getByRole('button', { name: 'Expand table' }).click()
  await table.getByRole('button', { name: 'Row 1, Page: Guide' }).click()
  await table.getByRole('button', { name: 'Open Link' }).click()
  await expect(table).toHaveCount(0)
  await expect(page.locator('.browser-pane')).toBeVisible()
  expect(await opened()).toHaveLength(2)
})

test('your own message shows its formatting and keeps its lines, and copies as typed', async ({
  hq: { app, page, server },
}, info) => {
  const typed =
    'Make it **bold** and `short`, see https://example.com/a\n# not a heading\n- still a dash\n\n```js\nconst oak = 1\n```\n![x](https://example.com/x.png) <b>raw</b>'
  const mine = rows(server).findLast((row) => row.role === 'user')!
  mine.text = mine.content = typed
  await jasper(page)
  const bubble = page.locator('.chat .message.user .bubble').last()
  await expect(bubble.locator('strong')).toHaveText('bold')
  await expect(bubble.locator('p code')).toHaveText('short')
  await expect(bubble.getByRole('link')).toHaveText('https://example.com/a')
  await expect(bubble.locator('pre')).toHaveText('const oak = 1')
  await expect(bubble.locator('h1,li,img,b')).toHaveCount(0)
  expect(await bubble.locator('p').first().innerText()).toBe(
    'Make it bold and short, see https://example.com/a\n# not a heading\n- still a dash',
  )
  await expect(bubble).toContainText('![x](https://example.com/x.png) <b>raw</b>')
  await bubble.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('mine.png') })
  await bubble
    .locator('p')
    .first()
    .click({ button: 'right', position: { x: 4, y: 30 } })
  await page.getByRole('menuitem', { name: 'Copy', exact: true }).click()
  await expect.poll(() => app.evaluate(async ({ clipboard }) => (await clipboard.readText()).replaceAll('\r\n', '\n'))).toBe(typed)
})
