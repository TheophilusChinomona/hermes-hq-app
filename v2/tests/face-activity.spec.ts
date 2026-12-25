import { test, expect, jasper } from './support/fixture'
import { HEAD_KEY, defaultHead, storedHead } from '../src/hq/heads/head'

test('the same Bot shows distinct still poses for browser, search, completion, errors and questions', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  const face = page.locator('.chat-title .face')
  const emit = (type: string, p: Record<string, unknown> = {}, turn = 'a') =>
    server.send('jasper', 'jasper-main', type, p, turn)
  const drawings = new Set<string>()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    if (colorScheme === 'light') await resize(520, 500)
    const state = async (name: string) => {
      await expect(face).toHaveAttribute('data-activity', name)
      await expect(face.locator('.face-body')).toHaveCSS('animation-name', 'none')
      const expression = face.locator('.face-expression')
      await expect(expression.locator('path').first()).toHaveCSS('stroke-width', '4px')
      const drawing = await expression.evaluate((el) => el.innerHTML)
      expect(drawing).not.toContain('private')
      drawings.add(drawing)
      await face.screenshot({ path: info.outputPath(colorScheme + '-' + name + '.png') })
    }
    const id = colorScheme
    emit('message.start', {}, id)
    await state('thinking')
    for (const [tool, pose] of [
      ['web_search', 'searching'],
      ['browser_click', 'browsing'],
    ]) {
      emit('tool.start', { tool_id: tool, name: tool, args: { query: 'private' } }, id)
      await state(pose)
      emit('tool.complete', { tool_id: tool, name: tool, result_text: 'OK' }, id)
    }
    emit('message.complete', { text: 'Finished the sample.', status: 'completed' }, id)
    await state('success')
    emit('message.start', {}, id + '-retry')
    emit('error', { message: 'Fixture error' }, id + '-retry')
    await state('failure')
    expect(drawings.size).toBe(5)
  }
  emit('message.start', {}, 'question')
  emit('clarify.request', { prompt_id: 'card', reason: 'The studio needs a sample count.', question: 'One or two?' }, 'question')
  await expect(face).toHaveAttribute('data-activity', 'asking')
  await expect(page.getByText('One or two?')).toBeVisible()
})

test('decorative blinks rotate through the visible rail and stop with reduced motion', async ({
  hq: { page },
}) => {
  await jasper(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sidebar = page.locator('.bot-entry:not(.selected) .bot-portrait .face')
  await expect.poll(() => sidebar.count()).toBeGreaterThan(2)
  const marked = page.locator('.bot-entry:not(.selected) .bot-portrait [data-blink]')
  const seen = new Set<string>()
  for (let i = 0; i < 3; i++) {
    await expect(page.locator('.face[data-blink]')).toHaveCount(0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(marked).toHaveCount(1)
    seen.add(await marked.evaluate(face => face.closest('.bot-button')!.getAttribute('data-profile')!))
    await page.emulateMedia({ reducedMotion: 'reduce' })
  }
  expect(seen.size).toBeGreaterThan(1)
  await expect(page.locator('.face[data-blink]')).toHaveCount(0)
})

test('HQ keeps two independent eyes through work, replies and a single reaction, and stops for Reduce Motion', async ({
  hq: { page, server, resize },
}, info) => {
  const bot = server.profiles.find((row) => row.name === 'jasper')!
  bot.ui_meta[HEAD_KEY] = storedHead({ ...defaultHead('jasper'), form: 'heart', accentDot: true })
  await page.reload()
  await jasper(page)
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
  const face = page.locator('.chat-title .face[data-theme="hq"]')
  const send = (type: string, data: Record<string, unknown> = {}, turn = 'samples') =>
    server.send('jasper', 'jasper-main', type, data, turn)
  const motion = () => face.evaluate((svg) =>
    Array.from(svg.querySelectorAll('.dh-body, .dh-face > rect'), (el) => el.getAnimations().length))
  const check = async (activity: string) => {
    await expect(face).toHaveAttribute('data-activity', activity)
    await expect(face.locator('.dh-face > rect')).toHaveCount(2)
    await expect.poll(motion, { timeout: process.platform === 'win32' ? 20_000 : undefined }).toEqual([1, 1, 1])
  }
  await expect(face).toBeVisible()
  const outline = await face.locator('.dh-shell').getAttribute('d')
  send('message.start')
  await check('thinking')
  const eye = face.locator('.dh-face > rect').first()
  const frame = await eye.evaluate((el) => getComputedStyle(el).transform)
  await expect.poll(() => eye.evaluate((el) => getComputedStyle(el).transform)).not.toBe(frame)
  send('tool.start', { name: 'read_file', tool_id: 'list' })
  await check('reading')
  const body = face.locator('.dh-body')
  // Check the body that drives the loop at the finish event itself. A
  // terminal pose can expire between polls and hand back to the idle face.
  const finishesWithoutLooping = () => body.evaluate(async (el) => {
    const animation = el.getAnimations()[0]
    const ended = new Promise<void>((resolve) => {
      animation.addEventListener('finish', () => resolve(), { once: true })
    })
    animation.finish()
    await ended
    return el.getAnimations()[0] === animation && animation.playState === 'finished'
  })
  await face.evaluate((svg) => svg.setAttribute('inert', ''))
  await expect.poll(() => body.evaluate((el) => el.getAnimations()[0]?.playState)).toBe('paused')
  // A finish event queued just as the conversation is covered must not
  // start the next routine until the conversation is visible again.
  expect(await finishesWithoutLooping()).toBe(true)
  await face.evaluate((svg) => svg.removeAttribute('inert'))
  await expect.poll(() => body.evaluate((el) => el.getAnimations()[0]?.playState)).toBe('running')
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await resize(520, 500)
  await expect.poll(motion).toEqual([0, 0, 0])
  await expect(face.locator('.dh-face')).not.toHaveCSS('transform', 'none')
  await face.screenshot({ path: info.outputPath('hq-reading-still.png') })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await check('reading')
  send('tool.complete', { name: 'read_file', tool_id: 'list', result_text: 'Samples' })
  send('message.delta', { text: 'Found', offset: 0, segment: 1 })
  await check('replying')
  send('message.complete', { text: 'Found the list.', status: 'completed' })
  await check('success')
  expect(await finishesWithoutLooping()).toBe(true)
  await expect(face).not.toHaveAttribute('data-activity', 'success')
  await expect.poll(motion).toEqual([0, 0, 0])
  send('message.start', {}, 'retry')
  send('error', { message: 'Fixture error' }, 'retry')
  await check('failure')
  expect(await finishesWithoutLooping()).toBe(true)
  await expect(face.locator('.dh-shell')).toHaveAttribute('d', outline!)
  await expect(face.locator('.dh-accent')).toHaveCount(0)
  expect(server.calls.some((call) => call.method === 'profiles.configure')).toBe(false)
})
