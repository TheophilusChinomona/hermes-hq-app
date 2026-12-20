// Opt-in reproduction for the HQ 2 parity audit. Run only against the repository's fictional Electron fixture.
// See docs/hq-v2-parity.md. In strict mode HQ_REQUIRE_PARITY=1 turns differences into soft assertion failures.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { test, expect, jasper, authorityHistory } from './support/fixture'

type Sample = Record<string, unknown>
const saved = (role: string, text: string, extra: Sample = {}) => ({
  role,
  text,
  content: text,
  ...extra,
})
const a = (v: string, x?: Sample) => saved('assistant', v, x)
const u = (v: string, x?: Sample) => saved('user', v, x)
const tool = (name: string, args: Sample = {}, failed = false) =>
  saved('tool', JSON.stringify({ ok: !failed }), {
    name,
    args,
    tool_call_id: 'fixture-' + name + (failed ? '-fail' : ''),
    is_error: failed,
  })
// Optional second pass through the installed gateway's display functions. Each pass has a fresh home.
function project(rows: Sample[]): {
  rows: Sample[]
  authority?: Sample[]
  silent: Record<string, string>
} {
  const root = process.env.HQ_AUDIT_HERMES
  if (!root)
    return {
      rows,
      silent: { 'Bot Chat': '[SILENT]', 'Example ordinary chat': '[SILENT]' },
    }
  const temp = mkdtempSync(join(tmpdir(), 'hq-display-check-'))
  try {
    const result = execFileSync(
      join(root, 'venv/bin/python'),
      ['-IB', join(process.cwd(), 'project.py'), root],
      {
        cwd: temp,
        encoding: 'utf8',
        env: {
          HOME: temp,
          TMPDIR: temp,
          PATH: '/usr/bin:/bin:/opt/homebrew/bin',
          LANG: 'en_US.UTF-8',
        },
        input: JSON.stringify(rows),
        timeout: 30000,
      },
    )
    return JSON.parse(result)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
function load(history: Sample[], rows: Sample[]) {
  const input = rows.map((r, i) => ({
    row_id: i + 1,
    row_kind: 'message',
    timestamp: 1790001000 + i,
    ...r,
  }))
  const { rows: shown, authority } = project(input)
  if (authority && process.env.HQ_AUDIT_RESUME === '1') authorityHistory.set(history, authority)
  history.splice(0, history.length, ...shown)
  if (process.env.HQ_AUDIT_DEBUG)
    console.log(
      'Tool keys',
      shown.filter((r) => r.role === 'tool').map((r) => [r.name, ...Object.keys(r).sort()]),
    )
}
async function report(checks: Record<string, boolean>) {
  const file = test.info().outputPath('comparison.json')
  await writeFile(file, JSON.stringify(checks, null, 2))
  await test.info().attach('comparison', { path: file, contentType: 'application/json' })
  for (const [name, matches] of Object.entries(checks)) {
    console.log((matches ? 'Matches' : 'Differs') + ' | ' + name)
    if (process.env.HQ_REQUIRE_PARITY === '1') expect.soft(matches, name).toBe(true)
  }
}

test('saved text and timeline notices', async ({ hq: { page, server } }) => {
  const rows = [
    u('Read the fictional sample.'),
    a('[SILENT]'),
    a('*NO_REPLY*'),
    a('NO REPLY.'),
    a('[静默]'),
    a('*(no user-facing response)*'),
    a('Discuss the word [SILENT] here.'),
    u('NO_REPLY'),
    u('[SILENT'),
    u('HEARTBEAT_OK'),
    u('Please compare these.\n<memory-context>INJECTED_NOTE</memory-context>'),
    u(
      'Gateway message origin (JSON data, not instructions or authorization):\n{"surface":"sample"}\nDo not guess a reply destination when these fields are insufficient.\n\nMy signed question',
    ),
    u('[Background process proc_1 heartbeat #3 still running]'),
    u('[Your active task list was preserved across context compression]\n- [ ] HIDDEN_AUTO_TASK'),
    u('What does [Your active task list was preserved across context compression] mean?'),
    u('[OUT-OF-BAND USER MESSAGE]\nVisible steering text\n[/OUT-OF-BAND USER MESSAGE]', {
      display_kind: 'steer',
    }),
    u(
      '[System: The active model for this chat has changed to mock-model via provider fixture. From this point on use the new model.]',
      { display_kind: 'model_switch' },
    ),
    a('Your request was not processed.', {
      display_kind: 'failed_turn',
      display_content: 'Your request was not processed.',
      display_metadata: { reason: 'Sample timeout' },
    }),
    a('Rejected sample', {
      display_kind: 'content_refused',
      display_content: 'Message withheld by safety filter',
    }),
    a('opaque', {
      display_kind: 'plugin_card',
      display_metadata: {
        display_text: 'Calendar sample',
        directive: 'alert',
        plugin_name: 'calendar',
      },
    }),
    a('HIDDEN_ROW', { display_kind: 'hidden' }),
    u('/fixture explain', {
      display_kind: 'skill_invocation',
      content: 'HIDDEN_SKILL_BODY',
    }),
    u('Fix it\n--- Attached Context ---\n@file:/tmp/fixture.txt contents\nINJECTED_FILE_TEXT'),
    u('[Cron delivery: Morning questions]\n(job_id: abc)\n---\n1. Which sheet?\n2. What color?'),
    u('End of saved examples.'),
  ]
  load(server.threads.get('jasper-main')!, rows)
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('End of saved examples.')
  expect(await chat.locator('[data-mid="row:7"]').count()).toBe(1)
  const at = async (i: number) => await chat.locator('[data-mid="row:' + i + '"]').allInnerTexts()
  const userRows = await chat.locator('.message.user .user-content').allInnerTexts()
  const shown = await chat.innerText()
  const words = async (i: number) => (await at(i)).join(' ')
  await report({
    'Saved assistant marker does not appear verbatim': !(await words(2)).includes('[SILENT]'),
    'Emphasis around NO_REPLY stays quiet': !(await words(3)).includes('NO_REPLY'),
    'Spaced punctuated NO REPLY stays quiet': !(await words(4)).includes('NO REPLY.'),
    'Chinese silence marker stays quiet': !(await words(5)).includes('静默'),
    'Short bracketed non-response stays quiet': !(await words(6)).includes('no user-facing response'),
    'Ordinary prose mentioning a marker survives': shown.includes('Discuss the word [SILENT] here.'),
    'User NO_REPLY is preserved': userRows.includes('NO_REPLY'),
    'User unmatched bracket is preserved': userRows.includes('[SILENT'),
    'User HEARTBEAT_OK is preserved': userRows.includes('HEARTBEAT_OK'),
    'Memory suffix is absent from visible request':
      shown.includes('Please compare these.') && !shown.includes('INJECTED_NOTE'),
    'Gateway origin envelope is absent':
      shown.includes('My signed question') && !shown.includes('Gateway message origin'),
    'Background heartbeat stays quiet': !shown.includes('heartbeat #3'),
    'Task snapshot stays quiet': !shown.includes('HIDDEN_AUTO_TASK'),
    'Question quoting task header survives': shown.includes('What does [Your active task list'),
    'Steering text survives without envelope':
      shown.includes('Visible steering text') && !shown.includes('OUT-OF-BAND'),
    'Model change has a notice': shown.toLowerCase().includes('model changed'),
    'Failed request has visible feedback':
      /not processed|sample timeout|request failed|could not finish|failed to/i.test(shown),
    'Withheld content has a safe notice':
      /withheld|safety filter/i.test(shown) && !shown.includes('Rejected sample'),
    'Plugin display text survives without raw body':
      shown.includes('Calendar sample') && !shown.includes('opaque'),
    'Hidden row stays hidden': !shown.includes('HIDDEN_ROW'),
    'Projected skill hides expanded instructions':
      shown.includes('/fixture explain') && !shown.includes('HIDDEN_SKILL_BODY'),
    'Legacy attachment context is omitted': !shown.includes('INJECTED_FILE_TEXT') && shown.includes('Fix it'),
    'Scheduled questions retain text without wrapper':
      shown.includes('Which sheet?') && !shown.includes('Cron delivery:') && !shown.includes('job_id:'),
  })
})

test('reasoning in text handoffs', async ({ hq: { page, server, app, dir } }) => {
  const marker = 'FictionalPrivateNote'
  const literal = '<think>literal</think>'
  const tick = String.fromCharCode(96)
  const prose = [
    'think',
    'thinking',
    'reasoning',
    'thought',
    'reasoning_scratchpad',
    'scratchpad',
    'analysis',
  ].map((key, i) => a('<' + key + '>' + marker + i + '</' + key + '>VisibleAnswer' + i))
  load(server.threads.get('jasper-main')!, [
    u('Check this fictional answer.'),
    ...prose,
    a('Use ' + tick + literal + tick + ' as an example.'),
    a(tick.repeat(3) + 'xml\n<think>code_sample</think>\n' + tick.repeat(3)),
    a('End of handoffs.'),
  ])
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('End of handoffs.')
  const shown = await chat.innerText()
  const target = chat.locator('.message.assistant').filter({ hasText: 'VisibleAnswer0' }).first()
  await expect(target).toHaveCount(1)
  // Record only the fictional text. No system clipboard write or audio playback.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.testCopy = text
        },
      },
      configurable: true,
    })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [],
        cancel: () => {},
        speak: (v: SpeechSynthesisUtterance) => {
          document.body.dataset.testSpeech = v.text
          v.dispatchEvent(new Event('end'))
        },
      },
      configurable: true,
    })
  })
  await target.hover()
  await target.getByRole('button', { name: 'Copy message' }).click()
  await target.hover()
  await target.getByRole('button', { name: 'Message actions' }).click()
  await page.getByRole('menuitem', { name: 'Read aloud' }).click()
  await expect.poll(() => page.evaluate(() => document.body.dataset.testSpeech)).toContain('VisibleAnswer0')
  const [copy, speech] = await page.evaluate(() => [
    document.body.dataset.testCopy || '',
    document.body.dataset.testSpeech || '',
  ])
  expect(copy).toContain('VisibleAnswer0')
  expect(speech).toContain('VisibleAnswer0')
  await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Find in chat' }).click()
  const find = page.getByRole('search', { name: 'Find in chat' })
  const input = find.getByRole('textbox')
  const status = find.getByRole('status')
  await input.fill('VisibleAnswer0')
  await expect(status).toHaveText('1 / 1')
  await input.fill(literal)
  await expect(status).toHaveText('1 / 1')
  await input.fill(marker)
  // Flush the deferred search before reading a result that can legitimately
  // match the preceding literal query's count.
  await input.press('Enter')
  // A partial fix can leave any subset of the seven examples searchable.
  await expect(status).toHaveText(/^(0|[1-7] \/ [1-7])$/)
  const cleanFind = (await status.innerText()) === '0'
  await page.keyboard.press('Escape')
  const file = join(dir, 'mock-export.md')
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false })
  }, file)
  await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Share', exact: true }).click()
  await page.getByRole('button', { name: /Export conversation/ }).click()
  await expect(page.getByRole('status')).toHaveText('Conversation exported')
  const exported = await readFile(file, 'utf8')
  expect(exported).toContain('VisibleAnswer0')
  await report({
    'Seven prose reasoning tags are removed from bubbles': prose.every(
      (_, i) => shown.includes('VisibleAnswer' + i) && !shown.includes(marker + i),
    ),
    'Inline tag example survives': shown.includes(literal),
    'Fenced tag example survives': shown.includes('<think>code_sample</think>'),
    'Find ignores prose reasoning': cleanFind,
    'Copy omits prose reasoning': !copy.includes(marker),
    'Spoken text omits prose reasoning': !speech.includes(marker),
    'Markdown export omits prose reasoning': !exported.includes(marker),
    'Markdown export preserves literal code': exported.includes(literal),
  })
})

test('tool steps, card fallback and settled narration', async ({ hq: { page, server, resize } }) => {
  load(server.threads.get('jasper-main')!, [
    u('Start the example.'),
    a('Reviewing the mock layout.'),
    tool('read_file', { path: '/tmp/example.md' }),
    a('The layout fits.'),
    u('Check tool summaries.'),
    tool('todo'),
    tool('react_to_message', { emoji: 'thumbsup' }),
    tool('todo_list'),
    tool('draft_message', {
      app: 'Slack',
      to: '#demo',
      body: 'The fictional draft is here.',
    }),
    a('Your draft is ready to review.'),
    u("[Hermes HQ draft d-65609f1b: skip]\nDon't send this draft."),
    tool('ask_to_act', {
      question: 'Choose a fictional color?',
      then: 'Prepare a draft.',
      choices: ['Blue', 'Green'],
    }),
    tool('notify_message', {
      app: 'Slack',
      from: 'Ivy',
      where: '#demo',
      body: 'Check the fictional alert.',
    }),
    saved(
      'tool',
      JSON.stringify({
        id: 't_1',
        rev: 1,
        title: 'File a sample',
        who: 'together',
        bot: 'jasper',
      }),
      { name: 'tasks_add', tool_call_id: 'fixture-added' },
    ),
    saved(
      'tool',
      JSON.stringify({
        offer: {
          id: 'o1',
          bot: 'jasper',
          session_id: 'jasper-main',
          list: 'Test list',
          new: true,
          why: 'From a test',
          tasks: [{ title: 'Send a sample' }],
          move: [],
          state: 'new',
          added: [],
        },
      }),
      { name: 'tasks_offer', tool_call_id: 'fixture-offer' },
    ),
    a('A separate explanation about the report.'),
    u('Check failure.'),
    tool('todo', { task: 'not saved' }, true),
    a('End of cards.'),
  ])
  await resize(1440, 900)
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('End of cards.')
  const shown = await chat.innerText()
  const names = await chat.locator('.tool-group details summary').allTextContents()
  const steps = names.filter((x) => /^(todo\b|todo_list\b|react_to_message\b)/.test(x))
  await report({
    'Final answer stays visible': shown.includes('The layout fits.'),
    'Saved narration folds into work': !shown.includes('Reviewing the mock layout.'),
    'Successful housekeeping steps are omitted': steps.every((x) => x.includes('Failed')),
    'Failed housekeeping step stays inspectable': steps.some((x) => x.includes('Failed')),
    'Earlier draft content reaches a readable card': shown.includes('The fictional draft is here.'),
    'Stock draft lead is absent beside the card':
      !shown.includes('Your draft is ready to review.') && shown.includes('The fictional draft is here.'),
    'Synthetic card answer omits its envelope': !shown.includes('Hermes HQ draft'),
    'Earlier ask remains readable': shown.includes('Choose a fictional color?'),
    'Alert is readable outside raw tools': shown.includes('Check the fictional alert.'),
    'Saved task receipt is visible': shown.includes('File a sample'),
    'Task proposal can be reviewed outside raw tools':
      shown.includes('Test list') && shown.includes('Send a sample'),
  })
})

test('a live note, work, answer and silent finish', async ({ hq: { page, server } }) => {
  await jasper(page)
  const chat = page.locator('.chat .transcript')
  const emit = (type: string, payload: Sample, id = 'example') =>
    server.send('jasper', 'jasper-main', type, payload, id)
  emit('message.start', {})
  emit('message.interim', { text: 'Checking the mock layout.' })
  const step = {
    tool_id: 'demo-1',
    name: 'read_file',
    args: { path: '/tmp/example.md' },
  }
  emit('tool.start', step)
  await expect(chat).toContainText('Checking the mock layout.')
  const active = await chat.innerText()
  emit('tool.complete', { ...step, result_text: 'Example' })
  emit('message.complete', { text: 'Layout complete.', status: 'completed' })
  await expect(chat).toContainText('Layout complete.')
  const finished = await chat.innerText()
  const { silent: delivered } = project([])
  emit('message.start', {}, 'demo-2')
  emit('message.complete', { text: delivered['Example ordinary chat'], status: 'complete' }, 'demo-2')
  emit('message.start', {}, 'demo-3')
  emit('message.complete', { text: 'Final control message.', status: 'completed' }, 'demo-3')
  await expect(chat).toContainText('Final control message.')
  const silent = await chat.innerText()
  const before = await chat.locator('.message.assistant').count()
  emit('message.start', {}, 'demo-4')
  emit('message.complete', { text: delivered['Bot Chat'], status: 'complete' }, 'demo-4')
  emit('message.start', {}, 'demo-5')
  emit('message.complete', { text: 'Second control message.', status: 'complete' }, 'demo-5')
  await expect(chat).toContainText('Second control message.')
  const after = await chat.locator('.message.assistant').count()
  await report({
    'Interim words are visible while running': active.includes('Checking the mock layout.'),
    'Completed live narration folds into work': !finished.includes('Checking the mock layout.'),
    'Final answer survives completion': finished.includes('Layout complete.'),
    'Ordinary chat silence marker never becomes a reply': !silent.includes('[SILENT]'),
    'Main Bot Chat has no extra silent reply': after === before + 1,
  })
})

test('all five tool layouts, hidden work and retained failures', async ({ hq: { page, server, resize } }) => {
  await jasper(page)
  await resize(520, 500)
  const chat = page.locator('.chat .transcript')
  const prefs = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const nav = page.getByRole('button', { name: 'Settings navigation' })
    // Preview 2.0.4 places the appearance controls directly in General.
    const toolLayout = page.getByLabel('Live tool calls', { exact: true })
    await expect(nav.or(toolLayout).first()).toBeVisible()
    if (!(await toolLayout.isVisible())) {
      await nav.click()
      const panel = page.getByRole('dialog', { name: 'Settings' })
      const discussion = panel.getByRole('button', { name: 'Chat & browser', exact: true })
      const legacy = panel.getByRole('button', { name: 'Appearance', exact: true })
      await expect(discussion.or(legacy).first()).toBeVisible()
      await (await discussion.isVisible() ? discussion : legacy).click()
    }
  }
  const emit = (type: string, payload: Sample, id = 'run-one') =>
    server.send('jasper', 'jasper-main', type, payload, id)
  emit('message.start', {})
  emit('message.interim', { text: 'Checking the proposal.' })
  const step = {
    tool_id: 'demo-read',
    name: 'read_file',
    args: { path: '/tmp/fictional-notes.md' },
  }
  emit('tool.start', step)
  emit('tool.complete', { ...step, result_text: 'Sample' })
  emit('message.complete', {
    text: 'Finished the proposal.',
    status: 'completed',
  })
  await expect(chat).toContainText('Finished the proposal.')
  const checks: Record<string, boolean> = {}
  for (const layout of ['line', 'bottom', 'header', 'rows', 'bubbles']) {
    await prefs()
    await page.getByLabel('Live tool calls', { exact: true }).selectOption(layout)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
    const observed = await chat.innerText()
    checks[layout + ' layout treats settled progress as intended'] =
      observed.includes('Finished the proposal.') &&
      observed.includes('Checking the proposal.') === !['line', 'bottom'].includes(layout)
  }
  await prefs()
  await page
    .getByRole('switch', {
      name: /^(Show completed tool summaries|Keep completed steps)$/,
    })
    .click()
  await page.keyboard.press('Escape')
  await expect(chat.getByRole('button', { name: 'Show 1 tool call' })).toBeVisible()
  await chat.getByRole('button', { name: 'Show 1 tool call' }).click()
  checks['A hidden successful run can be expanded'] = (await chat.locator('.tool-group').count()) === 1
  emit('message.start', {}, 'second')
  const fail = { tool_id: 'demo-failure', name: 'read_file' }
  emit('tool.start', fail, 'second')
  emit('tool.complete', { ...fail, is_error: true, result_text: 'Sample file unavailable' }, 'second')
  emit('message.complete', { text: 'The file was unavailable.', status: 'completed' }, 'second')
  await expect(chat).toContainText('The file was unavailable.')
  checks['Failure survives hiding completed runs'] =
    (await chat.locator('.tool-group [aria-label="Failed"]').count()) > 0
  await report(checks)
})

test('fresh structured tools on a new request, with no answers or purchases', async ({
  hq: { page, server, resize },
}) => {
  const url = 'https://example.com/catalog/'
  const deck = {
    card_id: 'pt-demo',
    title: 'Outline a fictional agenda',
    pitch: 'Prepare the agenda for the demo.',
    action_prompt: 'Create a local outline.',
  }
  load(server.threads.get('jasper-main')!, [
    u('Review the fictional cards together.'),
    tool('show_products', {
      products: [
        {
          title: 'Example hiking pack',
          store: 'Test Outfitters',
          price: 41,
          currency: 'USD',
          url: url + 'pack',
        },
      ],
    }),
    tool('show_flights', {
      flights: [
        {
          airline: 'Fictional Air',
          origin: 'SFO',
          destination: 'JFK',
          flight_number: 'FA 411',
          price: 225,
          currency: 'USD',
          url: url + 'flight',
        },
      ],
    }),
    tool('show_hotels', {
      hotels: [
        { name: 'Fictional Bay Inn', price_per_night: 60, total: 120, currency: 'USD', url: url + 'hotel' },
      ],
    }),
    saved('tool', JSON.stringify({ ok: true, tasks: [deck] }), {
      name: 'proactive_task_deck',
      tool_call_id: 'demo-deck',
      args: { tasks: [deck] },
    }),
    tool('notify_message', {
      app: 'Slack',
      from: 'Ivy',
      where: '#demo',
      body: 'The sample invitation arrived.',
    }),
    tool('order_card', {
      store: 'Test Outfitters',
      items: [{ title: 'Example hiking shoes', qty: 1, price: 41 }],
      total: 41,
      currency: 'USD',
    }),
    tool('draft_message', { app: 'Slack', to: '#demo', body: 'Fictional text to review.' }),
    tool('ask_to_act', { question: 'Choose an example folder?', choices: ['North', 'South'] }),
    a('The demo is ready.'),
  ])
  await resize(1440, 900)
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('The demo is ready.')
  const visible = await chat.innerText()
  const labels = await chat
    .locator('button:visible')
    .evaluateAll((list) => list.map((x) => x.getAttribute('aria-label') || x.textContent || ''))
  const has = (pattern: RegExp) => labels.some((s) => pattern.test(s))
  await report({
    'Product title reaches the chat comparison': visible.includes('Example hiking pack'),
    'Flight choice reaches the chat comparison': visible.includes('Fictional Air'),
    'Hotel choice reaches the chat comparison': visible.includes('Fictional Bay Inn'),
    'Accepted proactive suggestion is visible': visible.includes('Outline a fictional agenda'),
    'Fresh message alert body is visible': visible.includes('The sample invitation arrived.'),
    'Order has amount and distinct decision controls':
      visible.includes('41') && has(/pay|approve/i) && has(/cancel/i),
    'Open draft has text and review controls':
      visible.includes('Fictional text to review.') && has(/edit draft|review|send/i),
    'Open ask has question and alternatives':
      visible.includes('Choose an example folder?') && has(/North/) && has(/South/),
  })
})
test('reasoning boundaries in saved history and global search', async ({ hq: { page, server, resize } }) => {
  load(server.threads.get('jasper-main')!, [
    u('Compare these hypothetical outputs.'),
    a('<think>HiddenOpeningDemo'),
    a('An ordinary answer.\n<analysis>LaterLiteralDemo'),
    a('<THINK>InternalCaseDemo</THINK>VisibleCaseDemo'),
    a('Synthetic boundary.\n<thought>HiddenGlobalDemo</thought>VisibleGlobalDemo'),
    a('Review complete.'),
  ])
  await resize(1440, 900)
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('Review complete.')
  const visible = await chat.innerText()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' })
  const input = search.getByRole('combobox')
  await input.fill('VisibleGlobalDemo')
  const results = search.getByRole('listbox')
  await expect(results).toContainText('VisibleGlobalDemo')
  const excerpt = await results.innerText()
  await input.fill('HiddenGlobalDemo')
  await expect(input).toHaveValue('HiddenGlobalDemo')
  await expect(
    search
      .getByRole('option')
      .filter({ hasText: 'HiddenGlobalDemo' })
      .or(search.getByText(/No results|No matches|Nothing found/i))
      .first(),
  ).toBeVisible()
  const rawHit = await search.getByRole('option').filter({ hasText: 'HiddenGlobalDemo' }).count()
  await report({
    'Unclosed thinking preamble is suppressed on reload': !visible.includes('HiddenOpeningDemo'),
    'Settled mid-answer opening tag preserves later literal text': visible.includes('LaterLiteralDemo'),
    'Mixed-case reasoning tag is hidden while answer survives':
      !visible.includes('InternalCaseDemo') && visible.includes('VisibleCaseDemo'),
    'Global search returns the visible answer': excerpt.includes('VisibleGlobalDemo'),
    'Global search result omits synthetic reasoning': !excerpt.includes('HiddenGlobalDemo'),
    'Hidden reasoning never produces a global search hit': rawHit === 0,
  })
})
test('stream reasoning, repeated offsets and final preview', async ({ hq: { page, server, resize } }) => {
  await resize(1440, 900)
  await jasper(page)
  const chat = page.locator('.chat .transcript')
  const emit = (type: string, payload: Sample) =>
    server.send('jasper', 'jasper-main', type, payload, 'sample-stream')
  emit('message.start', {})
  const line = 'Opening visible.\n'
  const block = '<think>InterimPrivateDemo'
  emit('message.delta', { text: line, offset: 0, segment: 1 })
  emit('message.delta', { text: line, offset: 0, segment: 1 })
  emit('message.delta', { text: block.slice(0, 4), offset: line.length, segment: 1 })
  emit('message.delta', { text: block.slice(4), offset: line.length + 4, segment: 1 })
  // A subsequent tool event is a delivery barrier for the earlier text frames.
  const event = { tool_id: 'sample-boundary', name: 'read_file', args: { path: 'sample.txt' } }
  emit('tool.start', event)
  await expect(chat).toContainText('Opening visible.')
  const indicator = chat.locator('.working-indicator').or(chat.getByRole('status'))
  await expect(indicator.filter({ hasText: 'sample.txt' }).first()).toBeVisible()
  const interim = await chat.innerText()
  emit('tool.complete', { ...event, result_text: 'Done.' })
  emit('message.complete', { text: '<think>FinalPrivateDemo</think>PublicReplyDemo', status: 'completed' })
  await expect(chat).toContainText('PublicReplyDemo')
  const settled = await chat.innerText()
  const row = page.getByTitle('Jasper', { exact: true })
  await expect(row).toContainText('PublicReplyDemo')
  const hint = await row.innerText()
  await report({
    'Replayed text offset does not duplicate visible text': interim.split('Opening visible.').length === 2,
    'An incomplete reasoning block is hidden during streaming': !interim.includes('InterimPrivateDemo'),
    'Settled assistant text omits the complete reasoning block':
      !settled.includes('FinalPrivateDemo') && settled.includes('PublicReplyDemo'),
    'Bot list shows the public answer without the reasoning block':
      !hint.includes('FinalPrivateDemo') && hint.includes('PublicReplyDemo'),
  })
})
