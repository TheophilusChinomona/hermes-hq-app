import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { test, expect } from './support/fixture'
import { fakeInput } from './support/fake-input'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

const main = 'agent:main:main'
const side = 'agent:main:studio'
type Fields = Record<string, unknown>

test('The OpenClaw checklist docks above the message box, follows live changes and clears', async ({
  hq,
}, info) => {
  test.setTimeout(60000)
  const studio = await gateway(false)
  let card: Fields | null = {
    revision: 1,
    steps: [
      { step: 'Mix the ink', status: 'completed' },
      { step: 'Print the proofs', status: 'in_progress' },
    ],
  }
  studio.methods['progressCard.get'] = ({ sessionKey }: Fields) => ({
    sessionKey,
    card: sessionKey === main ? card : null,
  })
  try {
    const page = await openStudio(hq, studio)
    const pill = page.locator('.activity-pill')
    await expect(pill).toContainText('1/2')
    await pill.click()
    await page.locator('.activity-row[data-kind=tasks]').click()
    await expect(page.locator('.activity-card')).toContainText('Print the proofs')
    await page.screenshot({ path: info.outputPath('progress.png') })
    card = {
      revision: 2,
      steps: [
        { step: 'Mix the ink', status: 'completed' },
        { step: 'Print the proofs', status: 'completed' },
        { step: 'Pack the prints', status: 'in_progress' },
      ],
    }
    studio.event('progressCard.changed', { sessionKey: main })
    await expect(page.locator('.activity-card')).toContainText('Pack the prints')
    // Escape goes back one level at a time: the list, then the pill.
    await page.keyboard.press('Escape')
    await expect(page.locator('.activity-row[data-kind=tasks]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.activity-card')).toHaveCount(0)
    await expect(pill).toContainText('2/3')
    card = null
    studio.event('progressCard.changed', { sessionKey: main })
    await expect(pill).toHaveCount(0)
  } finally {
    studio.close()
  }
})

// Replace only the speech engine. The microphone, the bridge and the recognizer's own states are the real ones.
async function fakeRecognizer(app: ElectronApplication, words: string) {
  await app.evaluate(({ dialog }, words) => {
    dialog.showMessageBoxSync = () => 1
    const cp = process.getBuiltinModule('child_process')
    const { PassThrough } = process.getBuiltinModule('stream')
    const { EventEmitter } = process.getBuiltinModule('events')
    const original = cp.spawn
    cp.spawn = ((...args: Parameters<typeof cp.spawn>) => {
      const list = args[1]
      if (
        !Array.isArray(list) ||
        !list.includes('listen') ||
        !list.some((v) => String(v).endsWith('LiveWords.swift'))
      )
        return original(...args)
      const stdin = new PassThrough()
      const stdout = new PassThrough()
      const child = Object.assign(new EventEmitter(), {
        stdin,
        stdout,
        exitCode: null,
        kill() {
          stdin.destroy()
          stdout.destroy()
          child.emit('close')
        },
      })
      stdin.on('data', (data) => {
        if (data.some((v: number) => v !== 0))
          stdout.write(JSON.stringify({ type: 'partial', text: words }) + '\n')
      })
      stdin.on('end', () => stdout.end(JSON.stringify({ type: 'final', transcript: words + '.' }) + '\n'))
      return child
    }) as typeof cp.spawn
  }, words)
}
const sent = (studio: Awaited<ReturnType<typeof gateway>>) =>
  studio.calls.filter((c) => c.method === 'chat.send').map((c) => c.params as Fields)

test('OpenClaw chats dictate, send a memo as words with its recording, and talk hands-free on this Mac', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin', 'These use the Mac’s own speech recognition')
  test.setTimeout(90000)
  const studio = await gateway(false)
  try {
    const page = await openStudio(hq, studio)
    await fakeInput(page)
    await fakeRecognizer(hq.app, 'Order more paper')
    const { click, button } = toolbox(page)
    const composer = page.locator('#composer')
    await click('Start voice input')
    await expect(page.getByText('Order more paper', { exact: true })).toBeVisible()
    await click('Finish recording')
    await expect(composer).toHaveValue('Order more paper.')
    expect(sent(studio)).toHaveLength(0)
    await composer.fill('')

    await click('Composer actions')
    await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
    const memo = page.getByRole('dialog', { name: 'Voice memo' })
    await memo.getByRole('button', { name: 'Record voice memo' }).press('Space')
    await expect(memo.getByText('Order more paper', { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('memo.png') })
    await memo.getByRole('button', { name: 'Stop recording' }).click()
    await memo.getByRole('button', { name: 'Send memo' }).click()
    await expect.poll(() => sent(studio).length).toBe(1)
    expect(sent(studio)[0].message).toContain('Order more paper.')
    expect(sent(studio)[0].attachments).toHaveLength(1)
    const run = sent(studio)[0].idempotencyKey
    studio.event('chat', {
      sessionKey: main,
      runId: run,
      seq: 1,
      state: 'final',
      message: { role: 'assistant', content: 'Ordered.' },
    })
    await expect(page.getByText('Ordered.', { exact: true }).last()).toBeVisible()

    await expect(button('Start voice chat')).toBeEnabled()
    await click('Start voice chat')
    // This gateway's window has its own first conversation.
    await click('Start Talking')
    await click('Open call')
    const call = page.locator('.voice-dialog')
    await expect(call).toContainText('Listening')
    await expect(call).toContainText('Order more paper')
    await page.screenshot({ path: info.outputPath('talk.png') })
    await click('Finish speaking')
    await expect.poll(() => sent(studio).length).toBe(2)
    expect(sent(studio)[1].message).toBe('Order more paper.')
    await click('End call')
    await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  } finally {
    studio.close()
  }
})

async function sessions(page: Page) {
  await page.getByRole('button', { name: 'Sessions', exact: true }).click()
  return page.getByRole('main', { name: 'Sessions' })
}
test('Sessions shows OpenClaw groups, kinds and Snoozed, and a row has its own session actions', async ({
  hq,
}, info) => {
  test.skip(process.platform === 'linux')
  test.setTimeout(90000)
  const studio = await gateway(false)
  const now = Date.now()
  const extra: Fields[] = [
    { key: 'agent:main:posters', sessionId: 'p', label: 'Poster ideas', category: 'g1' },
    { key: 'agent:main:telegram:direct:42', sessionId: 't', label: 'Ink supplier', channel: 'telegram' },
    { key: 'agent:main:telegram:group:9', sessionId: 'g', label: 'Print fair', channel: 'telegram' },
    {
      key: 'agent:main:acp:one',
      sessionId: 'c',
      label: 'Fix the cutter',
      repoName: 'cutter',
      branch: 'blade',
      nodeHost: 'shed',
    },
    { key: 'agent:main:cron:restock', sessionId: 'j', label: 'Restock check', source: 'cron' },
    { key: 'agent:main:later', sessionId: 'l', label: 'Autumn stock', snoozedUntil: now + 86400000 * 3 },
  ].map((row) => ({ agentId: 'main', updatedAt: now - 90000, ...row }))
  const base = studio.methods['sessions.list']
  // A fixed time, so the chat is unchanged when it is deleted below.
  const patches = new Map<string, Fields>([[side, { updatedAt: now - 60000 }]])
  const removed = new Set<unknown>()
  Object.assign(studio.methods, {
    'sessions.list': (p: Fields) => ({
      sessions: [...(base(p) as { sessions: Fields[] }).sessions, ...extra]
        .filter((row) => (!p.agentId || row.agentId === p.agentId) && !removed.has(row.key))
        .map((row) => ({ ...row, ...patches.get(String(row.key)) })),
    }),
    'sessions.groups.list': () => ({ groups: [{ id: 'g1', name: 'Exhibition' }] }),
    'sessions.groups.defaults': () => ({ defaults: [{ name: 'Exhibition', cwd: '/Users/me/show' }] }),
    'sessions.patch': ({ key, ...change }: Fields) => {
      patches.set(String(key), { ...patches.get(String(key)), ...change })
      return { key }
    },
    'sessions.create': ({ key }: Fields) => {
      const made = String(key ?? 'agent:main:made-' + extra.length)
      extra.push({
        agentId: 'main',
        key: made,
        sessionId: 'new-side-chat',
        label: 'Made ' + extra.length,
        updatedAt: Date.now(),
      })
      return { key: made, sessionId: 'new-side-chat' }
    },
    'sessions.compact': () => ({ compacted: true }),
    'sessions.reset': () => ({ ok: true }),
    'sessions.delete': ({ key }: Fields) => {
      removed.add(key)
      return { deleted: true }
    },
  })
  const last = (method: string) => studio.calls.filter((c) => c.method === method).at(-1)?.params
  try {
    const page = await openStudio(hq, studio, true)
    let list = await sessions(page)
    const fold = (name: string) =>
      list.getByRole('button', { name, exact: false }).and(list.locator('.claw-fold'))
    const row = (name: string) => list.locator('.session-conversation').filter({ hasText: name }).first()
    const menu = async (name: string, ...path: string[]) => {
      await row(name).click({ button: 'right' })
      for (const item of path) await page.getByRole('menuitem', { name: item, exact: true }).click()
    }
    await expect(list.locator('.claw-fold')).toHaveText([
      /Exhibition/,
      /Side chats/,
      /Messages/,
      /Groups/,
      /Coding/,
      /Snoozed/,
      /Automation sessions/,
    ])
    await expect(list.getByText('Your groups')).toBeVisible()
    await expect(row('Autumn stock')).toHaveCount(0)
    await fold('Snoozed').click()
    await expect(row('Autumn stock')).toContainText('Snoozed until')
    await fold('Coding').click()
    await expect(row('Fix the cutter')).toContainText('cutter ⎇ blade · shed')
    await fold('Exhibition').click()
    const [headerX, rowX] = await Promise.all([
      fold('Exhibition').locator('svg').boundingBox(),
      row('Poster ideas').boundingBox(),
    ])
    expect(headerX!.x - rowX!.x).toBeLessThan(24)
    await expect(row('Poster ideas')).toBeVisible()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.screenshot({ path: info.outputPath('sessions-' + colorScheme + '.png') })
    }

    await menu('Autumn stock', 'Unsnooze')
    await expect
      .poll(() => last('sessions.patch'))
      .toMatchObject({ key: 'agent:main:later', snoozedUntil: null })
    await expect(fold('Snoozed')).toHaveCount(0)
    await row('Studio notes').click({ button: 'right' })
    await page.screenshot({ path: info.outputPath('row-menu.png') })
    await page.keyboard.press('Escape')
    await menu('Studio notes', 'Snooze', 'Tomorrow')
    await expect
      .poll(() => last('sessions.patch'))
      .toMatchObject({ key: side, snoozedUntil: expect.any(Number) })
    await expect(page.locator('.toast')).toHaveCount(1)
    await expect(page.locator('.toast')).toContainText('Find it in Snoozed')
    await expect(row('Studio notes')).toContainText('Snoozed until')
    await page.locator('.session-undo').getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => last('sessions.patch')).toMatchObject({ key: side, snoozedUntil: null })
    await expect(page.locator('.session-undo')).toHaveCount(0)
    await expect(fold('Snoozed')).toHaveCount(0)
    await row('Ink supplier').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Move to group' }).click()
    await page.getByRole('menuitemradio', { name: 'Exhibition' }).click()
    await expect
      .poll(() => last('sessions.patch'))
      .toMatchObject({ key: 'agent:main:telegram:direct:42', category: 'g1' })
    await expect(fold('Messages')).toHaveCount(0)

    await menu('Poster ideas', 'Compact session')
    await expect(page.locator('.toast')).toContainText('Session compacted on OpenClaw.')
    await menu('Poster ideas', 'Reset session…')
    const reset = page.getByRole('dialog', { name: 'Reset “Poster ideas”?' })
    await expect(reset).toContainText('start fresh')
    await page.screenshot({ path: info.outputPath('reset.png') })
    await reset.getByRole('button', { name: 'Cancel' }).click()
    expect(last('sessions.reset')).toBeUndefined()
    await menu('Poster ideas', 'Reset session…')
    await reset.getByRole('button', { name: 'Reset', exact: true }).click()
    await expect.poll(() => last('sessions.reset')).toMatchObject({ key: 'agent:main:posters' })
    await expect(reset).toHaveCount(0)
    await menu('Print fair', 'Delete chat…')
    await page
      .getByRole('dialog', { name: 'Delete “Print fair”?' })
      .getByRole('button', { name: 'Delete', exact: true })
      .click()
    await expect(row('Print fair')).toHaveCount(0)
    expect(last('sessions.delete')).toMatchObject({ key: 'agent:main:telegram:group:9' })

    // Share reads the whole conversation from the row, without opening it.
    const target = info.outputPath('shared.md')
    await hq.app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ filePath, canceled: false })
    }, target)
    await menu('Studio notes', 'Share or export chat…')
    const share = page.getByRole('dialog').filter({ hasText: /export/i })
    await share
      .getByRole('button', { name: /export/i })
      .first()
      .click()
    await expect(page.locator('.toast')).toContainText('Conversation exported')
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(target, 'utf8')).toContain('The press arrives on Friday.')
    await page.keyboard.press('Escape')

    // The main chat has the session actions, and nothing that would remove it.
    await row('Nova').click({ button: 'right' })
    await expect(page.getByRole('menuitem', { name: 'Reset session…' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Delete chat…' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: /^Mark as (un)?read$/ })).toBeVisible()
    await page.keyboard.press('Escape')

    await menu('Poster ideas', 'Fork chat')
    await expect
      .poll(() => last('sessions.create'))
      .toMatchObject({ parentSessionKey: 'agent:main:posters', fork: true })
    await expect(page.locator('.chat-title')).toContainText('Made')
    if (!(await list.isVisible())) list = await sessions(page)
    await list.getByRole('button', { name: 'New chat in Exhibition' }).click()
    await page.getByRole('menuitem', { name: 'Nova', exact: true }).click()
    await expect
      .poll(() => last('sessions.create'))
      .toMatchObject({ agentId: 'main', category: 'Exhibition', cwd: '/Users/me/show' })

    if (!(await list.isVisible())) list = await sessions(page)
    await row('Studio notes').click({ button: 'right' })
    await page.getByRole('menuitem', { name: /^Side Chat/ }).click()
    await expect(page.locator('.chat-title')).toContainText('Studio notes')
    await expect(page.getByRole('dialog', { name: /Side Chat/i })).toBeVisible()
    await page.keyboard.press('Escape')

    if (!(await list.isVisible())) list = await sessions(page)
    await page.getByRole('button', { name: /Sort and group chats/ }).click()
    await page.getByRole('menuitem', { name: 'Group by' }).click()
    await page.getByRole('menuitemradio', { name: 'Repo' }).click()
    await expect(fold('cutter')).toBeVisible()
    await expect(fold('Coding')).toHaveCount(0)

    // Deleting the open chat leaves it for the Bot's own.
    await row('Studio notes').click()
    await expect(page.locator('.chat-title')).toContainText('Studio notes')
    if (!(await list.isVisible())) list = await sessions(page)
    await menu('Studio notes', 'Delete chat…')
    await page
      .getByRole('dialog', { name: 'Delete “Studio notes”?' })
      .getByRole('button', { name: 'Delete', exact: true })
      .click()
    await expect(page.locator('.chat-title')).toContainText('Nova')
    await expect(page.locator('.chat-title')).not.toContainText('Studio notes')
    await expect(row('Studio notes')).toHaveCount(0)
    expect(last('sessions.delete')).toMatchObject({ key: side })
  } finally {
    studio.close()
  }
})

test('With all gateways together, an OpenClaw gateway keeps its sections and follows a renamed group', async ({
  hq,
}, info) => {
  test.skip(process.platform === 'linux')
  test.setTimeout(90000)
  const studio = await gateway(false)
  const at = Date.now() - 90000
  let group = 'Exhibition'
  Object.assign(studio.methods, {
    'sessions.list': () => ({
      sessions: [
        { agentId: 'main', key: main, sessionId: 'one', updatedAt: at },
        {
          agentId: 'main',
          key: 'agent:main:posters',
          sessionId: 'p',
          label: 'Poster ideas',
          category: 'g1',
          updatedAt: at,
        },
        {
          agentId: 'main',
          key: 'agent:main:telegram:direct:42',
          sessionId: 't',
          label: 'Ink supplier',
          channel: 'telegram',
          updatedAt: at,
        },
      ],
    }),
    'sessions.groups.list': () => ({ groups: [{ id: 'g1', name: group }] }),
    'sessions.groups.defaults': () => ({ defaults: [] }),
    'sessions.groups.rename': ({ to }: Fields) => {
      group = String(to)
      return { ok: true }
    },
  })
  try {
    const claw = await openStudio(hq, studio, true)
    await claw.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    // On the OpenClaw gateway its own list comes first, and every gateway is one choice away.
    const own = await sessions(claw)
    const fold = (list: Locator, name: string) => list.locator('.claw-fold').filter({ hasText: name })
    await expect(fold(own, 'Exhibition')).toBeVisible()
    const picker = own.getByLabel('Filter chats by gateway')
    await picker.selectOption('*')
    await expect(own.locator('.session-conversation').filter({ hasText: 'Poster ideas' })).toBeVisible()
    await expect(own.locator('.claw-fold')).toHaveCount(0)
    await picker.selectOption({ label: 'Print shop' })
    await expect(fold(own, 'Exhibition')).toBeVisible()

    // From another gateway the same chats are sectioned too.
    await hq.page.bringToFront()
    await hq.page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
    await hq.page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Sessions', exact: true })
      .click()
    const other = hq.page.locator('.sessions-page')
    await expect(other.locator('.session-conversation').filter({ hasText: 'Ink supplier' })).toBeVisible()
    await expect(other.locator('.claw-fold')).toHaveCount(0)
    await other.getByLabel('Filter chats by gateway').selectOption({ label: 'Print shop' })
    await expect(other.locator('.claw-fold')).toHaveText([/Exhibition/, /Messages/])
    await fold(other, 'Exhibition').click()
    await expect(other.locator('.session-conversation').filter({ hasText: 'Poster ideas' })).toBeVisible()
    await hq.page.screenshot({ path: info.outputPath('gateway-sections.png') })

    // A group renamed in Session workspace reaches the open lists.
    const renamed = await claw.evaluate(async () => {
      const call = (input: Record<string, unknown>) =>
        window.hq.call('clawTool', { profile: 'main', ...input } as never)
      const find = (panel: NonNullable<Awaited<ReturnType<typeof call>>['panel']>, label: string) =>
        panel.groups.flatMap((g) => g.rows.flatMap((r) => r.actions ?? [])).find((a) => a.label === label)!
      let { panel } = await call({ action: 'page', section: 'sessionWorkspace' })
      panel = (
        await call({ action: 'visit', page: panel!.id, id: find(panel!, 'Session groups').id, values: {} })
      ).panel
      const edit = find(panel!, 'Rename group')
      const { review } = await call({
        action: 'review',
        page: panel!.id,
        id: edit.id,
        values: { to: 'Autumn show' },
      })
      return (await call({ action: 'confirm', page: panel!.id, token: review!.token })).panel?.notice
    })
    expect(renamed).toBe('Group renamed.')
    await expect(fold(other, 'Autumn show')).toBeVisible()
    await expect(fold(own, 'Autumn show')).toBeVisible()
    await expect(fold(own, 'Exhibition')).toHaveCount(0)
  } finally {
    studio.close()
  }
})
