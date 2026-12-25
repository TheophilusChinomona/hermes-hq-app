import type { Page } from '@playwright/test'
import { test, expect, jasper, type Fixture } from './support/fixture'
import { services } from './support/services'

type Data = Record<string, any>
const site = '/Users/me/site'
const base = Math.floor(Date.now() / 1000) - 60
const work: [string, string, Data][] = [
  [
    'jasper-ready',
    'Header layout',
    {
      state: 'open',
      number: 12,
      branch: 'layout/header',
      checks: { state: 'passed', passed: 6, failed: 0, running: 0 },
      size: { files: 3, additions: 128, deletions: 12 },
    },
  ],
  [
    'jasper-broken',
    'Search box',
    { state: 'open', number: 14, checks: { state: 'failed', passed: 1, failed: 2, running: 0 } },
  ],
  [
    'jasper-draft',
    'Footer links',
    {
      state: 'draft',
      branch: 'footer',
      number: 15,
      items: [
        { state: 'draft', number: 15 },
        { state: 'merged', number: 9 },
      ],
    },
  ],
  ['jasper-landed', 'Color tokens', { state: 'merged', number: 8 }],
  ['jasper-plain', 'Release notes', { state: 'unknown' }],
]

function seed(server: Fixture, addon = true) {
  const state = { linked: undefined as string | undefined, closed: new Set<string>(), offline: false }
  server.projectLists.set('jasper', [
    { id: 'site', slug: 'site', name: 'Site', primary_path: site, created_at: 100 },
    { id: 'ledger', slug: 'ledger', name: 'Ledger', primary_path: '/Users/me/ledger', created_at: 90 },
  ])
  work.forEach(([id, title]) => {
    server.threads.set(id, [{ row_id: 5, role: 'assistant', text: title + ' is ready.' }])
    server.titles.set(id, title)
  })
  server.projectRows.set(
    'jasper/site',
    work.map(([id, title], index) => ({ id, title, cwd: site, last_active: base - index * 60 })),
  )
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params: Data) => {
    if (method === 'session.list') {
      const result = answer(profile, method, params) as { sessions: Data[] }
      for (const item of result.sessions) {
        const at = work.findIndex(([id]) => id === item.id)
        if (at >= 0) Object.assign(item, { cwd: site, last_active_at: base - at * 60 })
      }
      return result
    }
    if (method === 'projects.delete') {
      server.projectLists.set(
        profile,
        server.projectLists.get(profile)!.filter((item) => item.id !== params.id),
      )
      return { ok: true }
    }
    return answer(profile, method, params)
  }
  const calls = services(server, ({ profile, path, method, body }) => {
    if (!addon || profile !== 'jasper') return 404
    if (path.endsWith('/pr-repos')) {
      if (method === 'GET')
        return { repos: state.linked ? [{ project: site, path: state.linked, main: 'main' }] : [] }
      state.linked = String(body.path)
      return { repo: { ...body, main: 'main' } }
    }
    if (path.endsWith('/pr-mark')) {
      if (body.closed) state.closed.add(String(body.id))
      else state.closed.delete(String(body.id))
      return { ok: true, closed: body.closed }
    }
    if (path.endsWith('/pr-status')) {
      if (state.offline) return 503
      return {
        sessions: (body.sessions as Data[]).flatMap(({ id }) =>
          work
            .filter(([sid]) => sid === id)
            .map(([, , pull]) => ({
              profile,
              id,
              ...pull,
              ...(state.closed.has(id) && { state: 'closed', manual: true }),
            })),
        ),
      }
    }
    return 404
  })
  return { state, calls }
}
async function openProject(page: Page, name = 'Site') {
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Sessions', exact: true })
    .click()
  const list = page.getByRole('complementary', { name: 'Sessions', exact: true })
  await list.getByRole('button', { name: 'Projects', exact: true }).click()
  await list.getByRole('button', { name: new RegExp('^' + name) }).click()
  const row = (text: string | RegExp) => list.locator('.project-chat').filter({ hasText: text })
  const more = async (...path: string[]) => {
    await list.getByRole('button', { name: 'Project actions', exact: true }).click()
    for (const [index, label] of path.entries()) {
      const item = page.getByRole(
        index ? 'menuitemradio' : /^Coding/.test(label) ? 'menuitemcheckbox' : 'menuitem',
        { name: label, exact: true },
      )
      await item.press(index < path.length - 1 ? 'ArrowRight' : 'Enter')
    }
  }
  const titles = () => list.locator('.project-threads .section-title > span').allTextContents()
  return { list, row, more, titles }
}
const saved = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings') || '{}').sessionPrefs)
const shot = (page: Page, name: string) =>
  page.screenshot({ path: 'test-results/coding-' + name + '.png', scale: 'css' })

test('Coding project groups chats by stage, marks each row and links its folder', async ({
  hq: { page, server, resize },
}) => {
  const { state, calls } = seed(server)
  const { list, row, more, titles } = await openProject(page)
  await expect(row('Header layout')).toBeVisible()
  await expect(list.locator('.pull-mark')).toHaveCount(0)
  expect(calls.some((call) => call.path.endsWith('/pr-status'))).toBe(false)
  await more('Coding project')
  await expect.poll(async () => (await saved(page)).codingProjects).toEqual({ [site]: true })
  await expect.poll(() => state.linked).toBe(site)
  await expect.poll(titles).toEqual(['Ready for Review', 'Needs You', 'Active', 'Done1'])
  await expect(row('Header layout').locator('.pull-mark')).toHaveText('#12')
  await expect(row('Header layout')).toContainText('PR #12 · Checks passed · +128 −12')
  await expect(row('Search box').locator('.pull-mark')).toHaveText('#14 · 2 failed')
  await expect(row('Footer links').locator('.pull-mark')).toHaveText('#15+1')
  await expect(row('Release notes').locator('.pull-mark')).toHaveCount(0)
  await expect(row('Color tokens')).toHaveCount(0)
  await shot(page, 'stages')
  await list.getByRole('button', { name: /^Done/ }).last().click()
  await expect(row('Color tokens').locator('.pull-mark')).toHaveText('#8')
  const stages = list.getByRole('group', { name: 'Filter chats by stage' })
  await stages.getByRole('button', { name: 'Needs You, 1 chat' }).click()
  await expect(list.locator('.project-chat')).toHaveCount(1)
  await expect(row('Search box')).toBeVisible()
  await stages.getByRole('button', { name: 'Needs You, 1 chat' }).click()
  await expect(row('Header layout')).toBeVisible()
  // One question covers every row.
  const asked = calls.filter((call) => call.path.endsWith('/pr-status'))
  expect((asked[0].body.sessions as unknown[]).length).toBe(work.length)
  await row('Header layout')
    .getByRole('button', { name: 'Branch and pull requests: Header layout, Open #12' })
    .click()
  await expect(page.getByRole('dialog', { name: 'Branch and pull requests' })).toBeVisible()
  await page.keyboard.press('Escape')
  await row('Footer links').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Mark as closed' }).click()
  await expect(row('Footer links').locator('.pull-mark')).toHaveAttribute('data-state', 'closed')
  await row('Footer links').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reopen' }).click()
  await expect(row('Footer links').locator('.pull-mark')).toHaveAttribute('data-state', 'draft')
  // The last known marks stay when the gateway cannot answer.
  state.offline = true
  await list.getByRole('button', { name: 'Refresh list' }).last().click()
  await expect(row('Header layout').locator('.pull-mark')).toHaveText('#12')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'stages-dark')
  await resize(800, 560)
  expect(
    await list.locator('.project-chats').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await shot(page, 'stages-small')
  await page.getByRole('button', { name: 'Project actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Repository…' }).press('Enter')
  await expect(page.getByRole('dialog', { name: 'Linked repository' })).toBeVisible()
})

test('a gateway without the add-on says so once', async ({ hq: { page, server } }) => {
  seed(server, false)
  const { list, row, more } = await openProject(page)
  await more('Coding project')
  await expect(list.locator('.coding-note')).toHaveText('Pull request tracking needs the HQ add-on.')
  await expect(row('Header layout')).toBeVisible()
  await list.getByRole('button', { name: 'Project actions', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Repository…' })).toHaveCount(0)
})

test('a project sorts and filters its chats, and each chat has its own menu', async ({
  hq: { page, server },
}) => {
  seed(server)
  server.unreadSessions.add('jasper-plain')
  Object.assign(server.projectRows.get('jasper/site')!.at(-1)!, { unread: true })
  const { list, row, more, titles } = await openProject(page)
  const first = () => list.locator('.project-chat .session-subject').first()
  await expect(first()).toContainText('Release notes')
  await list.getByRole('button', { name: 'Filter chats by status, 5 open chats' }).click()
  await expect(page.getByRole('menuitemradio', { name: 'Working (0)' })).toBeDisabled()
  await page.getByRole('menuitemradio', { name: 'New (1)' }).click()
  await expect(list.locator('.project-chat')).toHaveCount(1)
  await list.getByRole('button', { name: 'Filter chats by status, New (1)' }).click()
  await page.getByRole('menuitem', { name: 'Show all chats' }).click()
  await expect(list.locator('.project-chat')).toHaveCount(5)
  await more('Sort', 'Newest')
  await expect(first()).toContainText('Header layout')
  await more('Sort', 'By Status')
  await expect.poll(titles).toEqual(['New', 'Earlier'])
  await shot(page, 'by-status')
  expect((await saved(page)).projectSorts).toEqual({ [site]: 'by-status' })
  await row('Search box').locator('.session-conversation').click({ button: 'right' })
  const labels = await page.getByRole('menuitem').allTextContents()
  for (const label of [
    'Mark as done',
    'Pin chat',
    'Mark as unread',
    'Rename chat',
    'Branch in new chat',
    'Share or export chat…',
    'Move to project…',
    'Color',
    'Delete chat',
  ])
    expect(labels).toContain(label)
  expect(labels).not.toContain('Archive chat')
  await shot(page, 'chat-menu')
  await page.getByRole('menuitem', { name: 'Mark as done' }).click()
  await expect.poll(() => server.archivedSessions.has('jasper-broken')).toBe(true)
  await expect.poll(titles).toEqual(['New', 'Earlier', 'Done'])
  await row('Search box').locator('.session-conversation').press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Mark as not done' }).click()
  await expect.poll(() => server.archivedSessions.has('jasper-broken')).toBe(false)
  await row('Footer links').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename chat' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('archiving agrees with the phone, and a saved project can be removed from Projects', async ({
  hq: { page, server },
}) => {
  seed(server)
  server.projectLists
    .get('jasper')!
    .push({
      id: 'older',
      slug: 'older',
      name: 'Older press',
      primary_path: '/Users/me/press',
      created_at: 80,
      archived: true,
    })
  const { list, more } = await openProject(page, 'Ledger')
  await more('Archive project')
  expect((await saved(page)).archivedProjects).toEqual(['/Users/me/ledger'])
  await expect(list.locator('[data-project="/Users/me/site"]')).toBeVisible()
  await expect(list.locator('[data-project="/Users/me/ledger"]')).toHaveCount(0)
  await list.getByRole('button', { name: 'Show archived projects' }).click()
  await expect(list.locator('[data-project="/Users/me/ledger"]')).toContainText('Archived')
  await expect(list.getByRole('button', { name: /^Older press/ })).toContainText('Archived')
  await shot(page, 'archived')
  await list.getByRole('button', { name: /^Older press/ }).click()
  const projects = page.getByRole('main', { name: 'Projects' }).or(page.getByRole('dialog')).last()
  await projects.getByRole('button', { name: 'Back', exact: true }).last().click()
  await projects.getByRole('button', { name: 'View archived' }).click()
  await projects.locator('.project-directory .row').filter({ hasText: 'Ledger' }).click()
  await expect(projects.getByRole('button', { name: 'Restore project' })).toBeVisible()
  expect(server.calls.some((call) => call.method === 'projects.archive')).toBe(false)
  await projects.getByRole('button', { name: 'Remove saved project…' }).click()
  const ask = page.getByRole('dialog', { name: 'Remove saved project?' })
  await expect(ask).toContainText('/Users/me/ledger')
  await shot(page, 'remove')
  await ask.getByRole('button', { name: 'Remove saved project' }).click()
  await expect(ask).toHaveCount(0)
  await expect(projects.locator('.project-directory .row').filter({ hasText: 'Ledger' })).toHaveCount(0)
  expect(server.projectLists.get('jasper')!.map((item) => item.id)).toEqual(['site', 'older'])
})

test('a chat listed without its message count can be renamed, and removal takes every copy', async ({
  hq: { page, server },
}) => {
  seed(server)
  server.projectLists
    .get('jasper')!
    .push(
      { id: 'notes', slug: 'notes', name: 'Notes', created_at: 70 },
      {
        id: 'press',
        slug: 'press',
        name: 'Press',
        primary_path: '/Users/me/press',
        created_at: 60,
        archived: true,
      },
    )
  server.projectLists.set('atlas', [
    { id: 'press-two', slug: 'press-two', name: 'Press', primary_path: '/Users/me/press', created_at: 60 },
  ])
  server.projectRows.set('jasper/notes', [{ id: 'jasper-plain', title: 'Release notes' }])
  const { row } = await openProject(page, 'Notes')
  await row('Release notes').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename chat' }).click()
  const rename = page.getByRole('dialog', { name: 'Rename chat' })
  await rename.getByLabel('Chat title').fill('Launch notes')
  await rename.getByRole('button', { name: 'Save' }).click()
  await expect(rename).toHaveCount(0)
  expect(server.titles.get('jasper-plain')).toBe('Launch notes')

  // The fixture's project list keeps its own copy of the title.
  await row('Release notes').locator('.session-conversation').click()
  await expect(page.locator('.chat .bubble')).toHaveText('Release notes is ready.')
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Projects', exact: true })
    .click()
  const projects = page.getByRole('main', { name: 'Projects' })
  await projects.getByRole('button', { name: 'View archived' }).click()
  await projects.locator('.project-directory .row').filter({ hasText: 'Press' }).click()
  await projects.getByRole('button', { name: 'Remove saved project…' }).click()
  const ask = page.getByRole('dialog', { name: 'Remove saved project?' })
  await expect(ask).toContainText('It is removed for every Bot that has it.')
  await ask.getByRole('button', { name: 'Remove saved project' }).click()
  await expect(ask).toHaveCount(0)
  expect(server.projectLists.get('jasper')!.some((item) => item.id === 'press')).toBe(false)
  expect(server.projectLists.get('atlas')).toEqual([])
})

// The gateway computer's Git and saved messages, beside the add-on's answers.
function gitServices(server: Fixture) {
  const sha = 'abcdef12' + '0'.repeat(32)
  const git: Data = { branch: 'layout/header', changed: 3, ahead: 1, behind: 0 }
  const file = {
    path: 'site/header.css',
    additions: 9,
    deletions: 1,
    patch: '@@ -1,1 +1,1 @@\n-color: red\n+color: blue',
  }
  const terminal = (id: number, command: string, output: string, exit_code = 0) => ({
    id,
    role: 'tool',
    timestamp: base - 600 + id,
    tool_name: 'terminal',
    args: { command },
    content: JSON.stringify({ output, exit_code }),
  })
  const calls = services(server, ({ profile, path, body, query, method }) => {
    if (profile !== 'jasper') return 404
    if (path === '/api/git/status' && query.get('path') === site) return git
    if (path === '/api/git/review/rev-parse')
      return query.get('ref') === 'refs/heads/' + git.branch ? { sha } : 404
    if (path === '/api/sessions/jasper-ready/messages')
      return {
        session_id: 'jasper-ready',
        profile,
        pagination: { order: 'latest', returned: 4, has_more: true },
        messages: [
          { id: 1, role: 'user', content: 'Tidy the header', timestamp: base - 600 },
          {
            id: 2,
            role: 'tool',
            timestamp: base - 590,
            tool_name: 'patch',
            args: { path: 'site/nav.css' },
            content: JSON.stringify({ success: true, diff: '@@ -1 +1 @@\n-gap: 1px\n+gap: 2px' }),
          },
          terminal(
            3,
            'git commit -am "Tidy header"',
            '[layout/header 1234567] Tidy header\n 1 file changed, 9 insertions(+), 1 deletion(-)',
          ),
          terminal(4, 'gh pr checks', 'Build\tpass\nLayout\tfail', 1),
        ],
      }
    if (path.endsWith('/pr-repos') && method === 'GET')
      return { repos: [{ project: site, path: site, main: 'main' }] }
    if (path.endsWith('/pr-status'))
      return {
        sessions: (body.sessions as Data[]).flatMap(({ id }) =>
          work
            .filter(([sid]) => sid === id)
            .map(([, , pull]) => ({
              profile,
              id,
              ...pull,
              ...(!!body.detail && { files: [file], title: 'Adjust the header' }),
            })),
        ),
      }
    return 404
  })
  return { git, sha, calls }
}

test('a coding project shows its folder’s branch and changes, with the commit in its details', async ({
  hq: { page, server },
}) => {
  seed(server)
  const { git, sha } = gitServices(server)
  const { list, more } = await openProject(page)
  const line = list.locator('.project-folder')
  await expect(line).toHaveText('site')
  await more('Coding project')
  await expect(line).toHaveText('sitelayout/header· 3 changed')
  await line.click()
  const details = page.getByRole('dialog', { name: 'Site' })
  await expect(details).toContainText('/Users/me/site')
  await expect(details).toContainText('layout/header · 3 changed files · 1 ahead')
  await expect(details).toContainText(sha.slice(0, 8))
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text
    }
  })
  await details.getByRole('button', { name: 'Copy commit abcdef12' }).click()
  await expect.poll(() => page.evaluate(() => document.body.dataset.copied)).toBe(sha)
  await shot(page, 'folder')
  Object.assign(git, { changed: 0, conflicted: 0, behind: 2 })
  await details.getByRole('button', { name: 'Refresh project status' }).click()
  await expect(details).toContainText('layout/header · Clean · 1 ahead · 2 behind')
  await page.keyboard.press('Escape')
  await expect(line).toContainText('Clean')
})

test('a coding chat shows its session history, and its Bot is asked to merge after one confirm', async ({
  hq: { page, server },
}) => {
  seed(server)
  const { calls } = gitServices(server)
  const { row, more } = await openProject(page)
  await more('Coding project')
  await expect(row('Header layout').locator('.pull-mark')).toBeVisible()
  await row('Header layout').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Session history' }).click()
  const history = page.getByRole('dialog', { name: 'Session history' })
  await expect(history).toContainText('Ready for review')
  await expect(history).toContainText('6 checks passed')
  await expect(history).toContainText('1 check failed')
  await expect(history).toContainText('1 passed · Layout')
  await expect(history).toContainText('Tidy header')
  await shot(page, 'history')
  await history.getByRole('button', { name: 'Commits 1' }).click()
  await expect(history).toContainText('layout/header · 1234567 · 1 file +9 −1')
  await expect(history).not.toContainText('1 check failed')
  await history.getByRole('button', { name: 'Files 1' }).click()
  await expect(history).toContainText('site/header.css+9 −1')
  await history.getByText('site/nav.css').click()
  await expect(history.locator('details[open] pre')).toContainText('+gap: 2px')
  await shot(page, 'history-files')
  await history.getByRole('button', { name: 'Load older activity' }).click()
  await expect(history).toContainText('Only recent session activity is available.')
  expect(
    calls.filter((call) => call.path.endsWith('/messages')).map((call) => call.query.get('limit')),
  ).toEqual(['120', '500'])
  await history.getByRole('button', { name: 'Pull request 12' }).click()
  await expect(history).toHaveCount(0)
  const review = page.getByRole('dialog', { name: 'Branch and pull requests' })
  await review.getByText('site/header.css', { exact: true }).last().click()
  await expect(review).toContainText('Adjust the header')
  await page.keyboard.press('Escape')

  // A draft in that chat stays where it is.
  await row('Header layout').locator('.session-conversation').click()
  await page.locator('#composer').fill('Keep this note')
  await row('Header layout').locator('.session-conversation').hover()
  await row('Header layout').getByRole('button', { name: 'Ask Jasper to merge: Header layout' }).click()
  const ask = page.getByRole('dialog', { name: 'Ask Jasper to merge' })
  await expect(ask).toContainText('Merge pull request #12.')
  await shot(page, 'merge')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(server.calls.some((call) => call.method === 'prompt.submit')).toBe(false)
  await row('Search box').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Ask Jasper to fix checks…' }).click()
  await page
    .getByRole('dialog', { name: 'Ask Jasper to fix checks' })
    .getByRole('button', { name: 'Send' })
    .click()
  await expect
    .poll(() =>
      server.calls
        .filter((call) => call.method === 'prompt.submit')
        .map((call) => (call.params as Data).text),
    )
    .toEqual(['The checks on pull request #14 are failing. Fix them.'])
  await expect(page.locator('.chat .bubble').last()).toContainText('pull request #14')
  await row('Header layout').locator('.session-conversation').click()
  await expect(page.locator('#composer')).toHaveValue('Keep this note')
})

test('a line comment goes straight to the Bot, and words that could not be sent can be copied', async ({
  hq: { page, server },
}) => {
  seed(server)
  gitServices(server)
  const { row, more } = await openProject(page)
  await more('Coding project')
  await row('Header layout').locator('.pull-mark').click()
  const review = page.getByRole('dialog', { name: 'Branch and pull requests' })
  await review.locator('details summary').click()
  await review.getByRole('button', { name: '1 +color: blue' }).click()
  await review.getByRole('textbox').fill('Use the token')
  await review.getByRole('button', { name: 'Send to Jasper' }).click()
  const words = 'In `site/header.css` line 1 (`+color: blue`):\n\nUse the token'
  await expect(review).toHaveCount(0)
  await expect
    .poll(() =>
      server.calls
        .filter((call) => call.method === 'prompt.submit')
        .map((call) => (call.params as Data).text),
    )
    .toEqual([words])
  server.send('jasper', 'jasper-broken', 'clarify.request', {
    prompt_id: 'finish',
    question: 'Which finish?',
    reason: 'The sample is ready.',
  })
  await row('Search box').locator('.session-conversation').click()
  server.send('jasper', 'jasper-broken', 'clarify.request', {
    prompt_id: 'finish',
    question: 'Which finish?',
    reason: 'The sample is ready.',
  })
  await expect(page.getByRole('group', { name: 'Hermes request' })).toBeVisible()
  await row('Search box').locator('.session-conversation').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Ask Jasper to fix checks…' }).click()
  await page
    .getByRole('dialog', { name: 'Ask Jasper to fix checks' })
    .getByRole('button', { name: 'Send' })
    .click()
  const failed = page.getByRole('dialog', { name: 'Couldn’t send message' })
  await expect(failed).toContainText('Answer the question in this chat first.')
  await expect(failed).toContainText('The checks on pull request #14 are failing. Fix them.')
  await expect(failed.getByRole('button', { name: 'Copy message' })).toBeVisible()
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(1)
})

test('a project made without a folder gets one named after it', async ({ hq: { page, server } }) => {
  seed(server)
  const made: Data[] = []
  services(server, ({ path, method, body }) => {
    if (path !== '/api/files/mkdir' || method !== 'POST') return 404
    made.push(body)
    return { ok: true, path: '/Users/me/Projects/spring-prints' }
  })
  const answer = server.answer.bind(server)
  let params: Data = {}
  server.answer = (profile, method, next: Data) => {
    if (method !== 'projects.create') return answer(profile, method, next)
    params = next
    const project = {
      id: 'spring',
      slug: 'spring',
      name: next.name,
      primary_path: next.folders[0],
      folders: [{ path: next.folders[0], is_primary: true }],
      created_at: 120,
    }
    server.projectLists.get('jasper')!.push(project as never)
    return { project }
  }
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Projects', exact: true })
    .click()
  const projects = page.getByRole('main', { name: 'Projects' })
  await projects.getByRole('button', { name: 'New project' }).click()
  await expect(projects).toContainText('Folder (optional)')
  await projects.getByLabel('Project name').fill('Spring prints')
  await expect(projects).toContainText('~/Projects/spring-prints')
  await shot(page, 'new-project')
  await projects.getByRole('button', { name: 'Create project' }).click()
  await expect(projects).toContainText('/Users/me/Projects/spring-prints')
  expect(made).toEqual([{ path: '~/Projects/spring-prints' }])
  expect(params).toMatchObject({
    name: 'Spring prints',
    folders: ['/Users/me/Projects/spring-prints'],
    use: false,
  })
})
