import { copyFile, rename, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, isolateTestPointer, jasper, test, type Session } from './support/fixture'
import { hold } from './support/hold'

test.use({ withAgent: true })

// An hour-scale PCM recording with a sparse silent body. Chromium can decode and
// seek it, while the fixture only needs to allocate the header.
async function recording(path: string) {
  const bytes = 96 * 1024 * 1024
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(bytes + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(16000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(bytes, 40)
  await writeFile(path, header)
  await truncate(path, bytes + header.length)
  return bytes / 16000
}

async function choose({ app, page, dir }: Session, ...names: string[]) {
  await app.evaluate(
    ({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    },
    names.map((name) => join(dir, name)),
  )
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Add files' }).click()
  await expect(page.locator('.attachment-tray strong')).toHaveText(names)
}

const bot = (page: Session['page'], profile: string) =>
  page.locator('#bot-list .bot-button[data-profile="' + profile + '"]').first()
const sends = (server: Session['server']) =>
  server.calls.filter((c) =>
    ['file.attach', 'image.attach_bytes', 'prompt.submit', 'approval.respond'].includes(c.method),
  )

async function holdCheck(app: Session['app'], slow: string) {
  // Delay only the fixture file's path resolution. Keep the real IPC, sealed
  // index, per-chat scheduler, revocation and renderer commit path in use.
  return app.evaluateHandle(({}, path) => {
    const fs = process.getBuiltinModule('fs/promises')
    const resolve = fs.realpath
    let release!: () => void
    const wait = new Promise<void>((done) => {
      release = done
    })
    const state = {
      started: false,
      finish: () => {
        Reflect.set(fs, 'realpath', resolve)
        release()
      },
    }
    Reflect.set(fs, 'realpath', async (...args: unknown[]) => {
      if (args[0] === path) {
        state.started = true
        await wait
      }
      return Reflect.apply(resolve, fs, args)
    })
    return state
  }, slow)
}

test('a slow file check blocks only its chat and cannot restore over a newer selection', async ({ hq }) => {
  const { app, page, dir, server } = hq
  await isolateTestPointer(app, page)
  const slow = join(dir, 'Studio.wav')
  await recording(slow)
  await writeFile(join(dir, 'Envelope.txt'), 'Sky blue')
  await writeFile(join(dir, 'Updated.txt'), 'Cobalt')
  await jasper(page)
  const draft = page.locator('#composer')
  const tray = page.locator('.attachment-tray strong')
  const send = page.getByRole('button', { name: 'Send message', exact: true })
  await draft.fill('Hold the studio recording')
  await choose(hq, 'Studio.wav')
  await bot(page, 'atlas').click()
  await draft.fill('Keep the envelope')
  await choose(hq, 'Envelope.txt')
  const saved = () =>
    page.evaluate(async () =>
      (await window.hq.call('draftIndex', undefined))
        .map((d) => [d.key, ...d.labels.map((f) => f.name)])
        .sort(),
    )
  await expect.poll(saved).toEqual([
    ['atlas::', 'Envelope.txt'],
    ['jasper::', 'Studio.wav'],
  ])
  await bot(page, 'jasper').click()
  await expect
    .poll(() => page.evaluate(async () => (await window.hq.call('recentChats', undefined))?.selected))
    .toBe('jasper::')

  const gate = await holdCheck(app, slow)
  try {
    await page.reload()
    await expect.poll(() => gate.evaluate((s) => s.started)).toBe(true)
    await expect(draft).toHaveValue('Hold the studio recording')
    await draft.fill('Edited during verification')
    await draft.press('Enter')
    await expect(send).toBeDisabled()
    await expect(tray).toHaveCount(0)
    await bot(page, 'atlas').click()
    await expect(draft).toHaveValue('Keep the envelope')
    await expect(tray).toHaveText(['Envelope.txt'])
    await expect(send).toBeEnabled()
    await bot(page, 'jasper').click()
    await expect(draft).toHaveValue('Edited during verification')
    await choose(hq, 'Updated.txt')
    await expect.poll(saved).toEqual([
      ['atlas::', 'Envelope.txt'],
      ['jasper::', 'Updated.txt'],
    ])
  } finally {
    await gate.evaluate((s) => s.finish())
    await gate.dispose()
  }
  await expect(send).toBeEnabled()
  await expect(tray).toHaveText(['Updated.txt'])
  await page.reload()
  await expect(tray).toHaveText(['Updated.txt'])
  await expect(draft).toHaveValue('Edited during verification')
  expect(sends(server)).toEqual([])
})

test('a replaced video needs a fresh pick while a slow recording and the draft stay intact', async ({
  hq,
}) => {
  const { app, page, dir, resize, server } = hq
  await isolateTestPointer(app, page)
  const clip = join(dir, 'Swatches.webm')
  const replacement = join(dir, 'Replacement.webm')
  const slow = join(dir, 'Sound.wav')
  await copyFile(join('tests', 'support', 'swatches.webm'), clip)
  await copyFile(clip, replacement)
  await recording(slow)
  await jasper(page)
  const draft = page.locator('#composer')
  const tray = page.locator('.attachment-tray')
  const send = page.getByRole('button', { name: 'Send message', exact: true })
  await draft.fill('Keep the reference audio')
  await choose(hq, 'Swatches.webm', 'Sound.wav')
  await expect(tray.locator('.video-thumb svg')).toBeVisible()
  await expect(tray.locator('.video-thumb img')).toHaveCount(0)
  const gate = await holdCheck(app, slow)
  try {
    await page.reload()
    await expect.poll(() => gate.evaluate((s) => s.started)).toBe(true)
    await rename(replacement, clip)
  } finally {
    await gate.evaluate((s) => s.finish())
    await gate.dispose()
  }
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const repair = tray.getByRole('button', { name: 'Choose Swatches.webm again' })
  await expect(repair).toBeVisible()
  await expect(tray.locator('strong')).toHaveText(['Swatches.webm', 'Sound.wav'])
  await expect(send).toBeDisabled()
  await draft.press('Enter')
  await expect(draft).toHaveValue('Keep the reference audio')
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, clip)
  await repair.press('Enter')
  await expect(tray.locator('.video-thumb svg')).toBeVisible()
  await expect(tray.locator('.video-thumb img')).toHaveCount(0)
  await expect(send).toBeEnabled()
  await page.reload()
  await expect(tray.locator('strong')).toHaveText(['Swatches.webm', 'Sound.wav'])
  await expect(send).toBeEnabled()
  await expect(draft).toHaveValue('Keep the reference audio')
  expect(sends(server)).toEqual([])
})

test('duplicate fixture wakes refresh a missed reply without losing or sending a media draft', async ({
  hq,
}) => {
  const { app, page, dir, server } = hq
  await isolateTestPointer(app, page)
  await recording(join(dir, 'Take.wav'))
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Before sleep')
  await choose(hq, 'Take.wav')
  await expect
    .poll(() =>
      server.calls.some((c) => c.profile === 'milo' && c.method === 'session.list' && c.params.title),
    )
    .toBe(true)
  const answer = server.answer.bind(server)
  const gate = hold()
  let reads = 0
  server.answer = (profile, method, params) => {
    if (profile === 'jasper' && method === 'session.list' && params.title) {
      reads++
      return gate.promise.then(() => answer(profile, method, params))
    }
    return answer(profile, method, params)
  }
  const sid = 'jasper-main'
  const message = 'A second take is ready for review.'
  try {
    await app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('suspend')
    })
    server.threads.get(sid)!.push({
      row_id: 14,
      role: 'assistant',
      text: message,
      content: message,
      timestamp: Date.now() / 1000,
    })
    server.sessionRevisions.set(sid, 2)
    await app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('resume')
      powerMonitor.emit('resume')
    })
    await expect.poll(() => reads).toBe(1)
    await draft.fill('Keep both takes after waking')
  } finally {
    gate.resolve()
    server.answer = answer
  }
  await expect(page.locator('.chat .message').filter({ hasText: message })).toHaveCount(1)
  await expect(draft).toHaveValue('Keep both takes after waking')
  await expect(page.locator('.attachment-tray strong')).toHaveText(['Take.wav'])
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled()
  expect(sends(server)).toEqual([])
})

test('rapid switches release inline playback and keep large draft media and post-GC retention bounded', async ({
  hq,
}, info) => {
  const { app, page, dir, server } = hq
  const profiles = ['jasper', 'atlas', 'tulip', 'orbit']
  const batch = process.env.HQ_MEDIA_SOAK === '1' ? 200 : 48
  test.setTimeout(batch === 200 ? 180_000 : 90_000)
  await isolateTestPointer(app, page)
  const source = join(dir, 'Playback.wav')
  const duration = await recording(source)
  const row = server.threads.get('orbit-main')!.at(-1)!
  row.text = row.content = 'Listen here.\nMEDIA: ' + source
  for (const profile of profiles) {
    await recording(join(dir, profile + '.wav'))
    await copyFile(join('tests', 'support', 'swatches.webm'), join(dir, profile + '.webm'))
    await bot(page, profile).click()
    await page.locator('#composer').fill('Review ' + profile)
    await choose(hq, profile + '.wav', profile + '.webm')
    await expect(page.locator('.attachment-tray .video-thumb svg')).toBeVisible()
    await expect(page.locator('.attachment-tray .video-thumb img')).toHaveCount(0)
  }
  const client = await page.context().newCDPSession(page)
  const samples = []
  try {
    for (let round = 1; round <= 5; round++) {
      await page.getByRole('button', { name: 'Preview audio in chat' }).press('Enter')
      const player = page.locator('.inline-attachment-content audio')
      await expect.poll(() => player.evaluate((el: HTMLAudioElement) => el.duration)).toBeCloseTo(duration, 1)
      const ticket = await player.evaluate((el: HTMLAudioElement) => {
        el.currentTime = el.duration - 2
        return el.src.split('/').at(-1)!
      })
      await expect.poll(() => player.evaluate((el: HTMLAudioElement) => el.seeking)).toBe(false)
      await expect
        .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
        .toBeCloseTo(duration - 2, 1)

      // Every click commits a distinct chat. Yield a frame so Chromium also
      // exercises mount/cleanup rather than batching a loop into one paint.
      const elapsed = await page.evaluate(
        async ({ profiles, batch }) => {
          const start = performance.now()
          for (let i = 0; i < batch; i++) {
            const profile = profiles[i % profiles.length]
            const entry = document.querySelector<HTMLButtonElement>(
              '#bot-list .bot-button[data-profile="' + profile + '"]',
            )!
            entry.click()
            const draft = document.querySelector<HTMLTextAreaElement>('#composer')!
            const files = [...document.querySelectorAll('.attachment-tray strong')].map(
              (el) => el.textContent,
            )
            if (
              draft.value !== 'Review ' + profile ||
              files.join() !== profile + '.wav,' + profile + '.webm' ||
              document.querySelector('.inline-attachment-content audio')
            )
              throw Error('Wrong draft or player at switch ' + i + ' to ' + profile)
            await new Promise<void>((done) => requestAnimationFrame(() => done()))
          }
          return Math.round(performance.now() - start)
        },
        { profiles, batch },
      )
      await expect(
        page.evaluate(
          (ticket) =>
            window.hq.call('mediaWindow', {
              ticket,
              playing: false,
              position: 0,
              volume: 1,
              muted: true,
              speed: 1,
            }),
          ticket,
        ),
      ).rejects.toThrow(/Open the recording again/)
      await client.send('HeapProfiler.collectGarbage')
      const { usedSize, backingStorageSize = 0 } = await client.send('Runtime.getHeapUsage')
      const { documents, nodes, jsEventListeners } = await client.send('Memory.getDOMCounters')
      samples.push({
        switches: batch * round,
        elapsed,
        usedSize,
        backingStorageSize,
        documents,
        nodes,
        jsEventListeners,
      })
    }
  } finally {
    await client.detach()
    await info.attach('media-switches.json', {
      body: JSON.stringify(samples),
      contentType: 'application/json',
    })
    if (process.env.HQ_MEDIA_SOAK === '1') console.log('HQ media switches', JSON.stringify(samples))
  }
  // Compare identical warmed end states. Leave headroom for V8 and React
  // caches while catching a retained recording or a growing tree of players.
  const first = samples[0],
    last = samples.at(-1)!
  expect(last.usedSize + last.backingStorageSize - first.usedSize - first.backingStorageSize).toBeLessThan(
    12 * 1024 * 1024,
  )
  expect(last.nodes - first.nodes).toBeLessThan(1000)
  expect(last.jsEventListeners - first.jsEventListeners).toBeLessThan(150)
  expect(last.documents).toBeLessThanOrEqual(first.documents + 1)
  expect(sends(server)).toEqual([])
})

test('each Bot’s face is drawn for its alerts and its drawing is then let go', async ({ hq }) => {
  const { app, page, server } = hq
  await app.evaluate(({ nativeImage }) => {
    const faces: number[] = ((globalThis as { drawnFaces?: number[] }).drawnFaces = [])
    const read = nativeImage.createFromDataURL
    nativeImage.createFromDataURL = (url) => {
      const image = read(url)
      const pixels = image.toBitmap()
      let opaque = 0
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 200) opaque++
      faces.push(pixels.length ? opaque / (pixels.length / 4) : 0)
      return image
    }
  })
  await page.reload()
  await expect(page.locator('#bot-list')).toBeVisible({ timeout: 30_000 })
  const drawn = () => app.evaluate(() => (globalThis as { drawnFaces?: number[] }).drawnFaces!)
  await expect.poll(async () => (await drawn()).length, { timeout: 30_000 }).toBe(server.profiles.length)
  // Each picture holds its Bot, with clear corners around it.
  for (const part of await drawn()) {
    expect(part).toBeGreaterThan(0.3)
    expect(part).toBeLessThan(1)
  }
  const client = await page.context().newCDPSession(page)
  try {
    await client.send('HeapProfiler.collectGarbage')
    expect((await client.send('Memory.getDOMCounters')).documents).toBeLessThan(server.profiles.length)
  } finally {
    await client.detach()
  }
})
