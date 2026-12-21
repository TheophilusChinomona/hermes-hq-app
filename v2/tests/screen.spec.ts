import { openViewer } from './support/viewer'
import { test, expect } from './support/fixture'
test('a Mac display opens on request and releases only its own control', async ({
  hq: { app, page, server },
}) => {
  server.display.mode = 'mac'
  await page.locator('.computer-card').click()
  await expect(page.locator('.computer-details').getByText('This Mac', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  expect(
    server.calls.filter((c) => c.method === 'display.observe' || c.method === 'display.thumbnail'),
  ).toHaveLength(0)
  const viewer = await openViewer(app, page, 'screen', () =>
    page.getByRole('button', { name: 'View screen' }).click(),
  )
  const take = viewer.getByRole('button', { name: 'Take control' })
  await expect(take).toBeEnabled({ timeout: 8000 })
  expect(server.display.opened).toBe(1)
  const screen = viewer.locator('.screen-viewport canvas')
  await expect
    .poll(() =>
      screen.evaluate(
        (canvas: HTMLCanvasElement) => canvas.getContext('2d')?.getImageData(1, 1, 1, 1).data[1],
      ),
    )
    .toBe(183)
  await screen.click()
  expect(server.display.pointers).toBe(0)
  expect(server.display.holder).toBe('agent')
  await take.click()
  const back = viewer.getByRole('button', { name: 'Give control back' })
  await expect(back).toBeEnabled()
  await screen.click()
  await expect.poll(() => server.display.pointers).toBeGreaterThan(0)
  await back.click()
  await expect(take).toBeEnabled()
  expect(server.display.holder).toBe('agent')
  await take.click()
  await expect(back).toBeEnabled()
  await viewer.getByRole('button', { name: 'Close dialog' }).click()
  await expect.poll(() => server.display.holder).toBe('agent')
  expect(server.calls.filter((c) => c.method === 'display.lease.release')).toHaveLength(2)
})
test('computer wake and stop require explicit actions and honor a different viewer', async ({
  hq: { app, page, server },
}) => {
  await page.locator('.computer-card').click()
  await page.getByRole('button', { name: 'Wake up' }).click()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  expect(server.display.mode).toBe('guest')
  await page.getByRole('button', { name: 'Confirm stop' }).click()
  await expect(page.getByRole('button', { name: 'Wake up' })).toBeVisible()
  server.display.holder = 'human'
  server.display.viewerHash = 'different'
  server.display.epoch = 1
  server.display.mode = 'guest'
  await page.getByRole('button', { name: 'Refresh computer' }).click()
  const viewer = await openViewer(app, page, 'screen', () =>
    page.getByRole('button', { name: 'View screen' }).click(),
  )
  await expect(viewer.getByText('Another viewer has control')).toBeVisible()
  await expect(viewer.getByRole('button', { name: 'Take control' })).toBeDisabled()
  await viewer.getByRole('button', { name: 'Close dialog' }).click()
  expect(server.calls.filter((c) => c.method.startsWith('display.lease.'))).toHaveLength(0)
})

test('force hand-back requires confirmation and returns control to the Bot without taking it',async({hq:{app,page,server}})=>{
  server.display.mode='mac'
  server.display.holder='human'
  server.display.viewerHash='another'
  server.display.epoch=3
  await page.locator('.computer-card').click()
  const viewer=await openViewer(app,page,'screen',()=>page.getByRole('button',{name:'View screen'}).click())
  const force=viewer.getByRole('button',{name:'Force hand-back'})
  await force.click()
  await viewer.getByRole('button',{name:'Cancel'}).click()
  expect(server.display.holder).toBe('human')
  await force.click()
  await viewer.getByRole('button',{name:'Return control to Bot'}).click()
  await expect(viewer.getByRole('button',{name:'Take control'})).toBeEnabled()
  expect(server.display.holder).toBe('agent')
  expect(server.calls.filter(c=>c.method==='display.lease.release')).toHaveLength(1)
  await viewer.getByRole('button',{name:'Close dialog'}).click()
})

test('failed live view offers screenshots and routes Mac setup back to the owner draft', async ({hq:{app,page,server}})=>{
  test.skip(process.platform!=='darwin')
  server.display.mode='mac'
  await page.locator('.computer-card').click()
  const view=page.getByRole('button',{name:'View screen'})
  await expect(view).toBeVisible()
  server.display.mode='sleep'
  server.display.installed=false
  const viewer=await openViewer(app,page,'screen',()=>view.click())
  await viewer.getByRole('button',{name:'Latest screenshots'}).click()
  await expect(viewer.getByRole('dialog',{name:'Latest screenshots'})).toBeVisible()
  await viewer.keyboard.press('Escape')
  await viewer.getByRole('button',{name:'Bot’s computer'}).click()
  await page.getByRole('button',{name:'Set up screen sharing'}).click()
  await page.getByRole('button',{name:'Review draft'}).click()
  await expect(page.locator('.attachment-tray')).toContainText('hermes-hq-screen-setup.zip')
})
