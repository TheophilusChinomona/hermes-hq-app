import { writeFile } from 'node:fs/promises'
import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
test('Live workspace terminal reviews takeover, paste and upload, replays gaps, and stops on detach', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const studio = await gateway(false)
  try {
    const t = {
      sessionId: 'one',
      title: 'Proofing',
      shell: '/bin/zsh',
      cwd: '/Samples',
      attached: true,
      owner: 'agent:main',
    }
    let buffer = 'Press ready\r\n'
    Object.assign(studio.methods, {
      'terminal.list': () => ({ sessions: [t] }),
      'terminal.attach': () => ({ ...t, buffer, seq: buffer.length }),
      'terminal.close': () => ({ ok: true }),
      'terminal.input': () => ({ ok: true }),
      'terminal.resize': () => ({ ok: true }),
      'terminal.upload': () => ({ path: '/Samples/House style.txt' }),
    })
    const file = info.outputPath('House style.txt')
    await writeFile(file, 'Fictional style guide')
    const page = await openStudio(hq, studio, true)
    const win = await hq.app.browserWindow(page)
    try {
      await win.evaluate((w) => {
        w.isFocused = () => true
      })
    } finally {
      await win.dispose()
    }
    await hq.app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, file)
    const { item, open, click, apply } = toolbox(page)
    await open('Live workspace')
    await item('Terminal').click()
    await apply('Take over')
    const terminal = page.locator('.claw-live-terminal')
    await expect(terminal).toContainText('Press ready')
    const input = page.locator('.shell-screen textarea')
    const sent = () =>
      studio.calls
        .filter((c) => c.method === 'terminal.input')
        .map((c) => c.params.data)
        .join('')
    await input.focus()
    await page.keyboard.type('abc')
    await expect.poll(sent).toBe('abc')
    await click('Upload files')
    const paste = page.getByRole('dialog', { name: 'Review paste' })
    await expect(paste.getByLabel('Text to paste')).toHaveValue("'/Samples/House style.txt'")
    expect(sent()).toBe('abc')
    await paste.getByRole('button', { name: 'Paste into shell' }).click()
    await expect.poll(sent).toBe("abc'/Samples/House style.txt'")
    buffer += 'Proof printed\r\n'
    studio.event('terminal.data', { sessionId: 'one', data: 'ed\r\n', seq: buffer.length })
    await expect(terminal).toContainText('Proof printed')
    expect(studio.calls.filter((c) => c.method === 'terminal.attach').length).toBe(2)
    await terminal.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('terminal.png') })
    studio.event('terminal.exit', { sessionId: 'one', reason: 'detached' })
    await expect(terminal).toContainText('Another operator took control.')
    await expect(terminal.getByRole('button', { name: 'Ctrl' })).toBeDisabled()
    await click('Terminal')
    await expect(terminal).toHaveCount(0)
    expect(studio.calls.filter((c) => c.method === 'terminal.close')).toHaveLength(0)
    expect(studio.calls.some((c) => c.method === 'terminal.resize')).toBe(true)
  } finally {
    studio.close()
  }
})
