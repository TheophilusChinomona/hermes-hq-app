import { test, expect, jasper } from './support/fixture'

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
