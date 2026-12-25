import test from 'node:test'
import { linkTarget } from '../src/shared/linkTarget'
import { attachmentOf, fileLinks } from '../src/shared/messages'
import { linkPaths } from '../src/shared/readable'
import { tileFiles } from '../src/shared/tileFiles'
import { pagePath } from '../src/shared/tileMaking'
import assert from 'node:assert/strict'
import { absoluteFolder, climbs, folderName, insideFolder, joinFolder, plainFolder, wholeDisk } from '../src/shared/folderPath'
import { owningFolder, projectDirectory } from '../src/shared/projectChats'
import { matchChange } from '../src/shared/changedFiles'
import { projectFinder, savedProjects } from '../src/shared/sessionProjects'
import { madePages } from '../src/shared/previewSuggestions'
import { stagedUpload } from '../electron/stagedUpload'
import type { ProjectInfo } from '../vendor/hermes/gateway-contract.generated'

const project = (id: string, name: string, path: string) =>
  ({ id, slug: id, name, created_at: 1, primary_path: path }) as ProjectInfo

test('one Windows folder has one spelling, and its name and parts read as Windows shows them', () => {
  for (const path of ['C:\\Users\\ivy\\Site', 'c:/Users/ivy/Site/', 'C:\\Users\\ivy\\Site\\\\'])
    assert.equal(plainFolder(path), 'C:\\Users\\ivy\\Site')
  assert.equal(plainFolder('c:/'), 'C:\\')
  assert.equal(plainFolder('/work/site//'), '/work/site')
  assert.equal(plainFolder('/'), '/')
  assert.equal(plainFolder(' '), '')
  // A backslash is an ordinary character in a Mac or Linux folder name.
  assert.equal(folderName('/work/a\\b'), 'a\\b')
  assert.equal(folderName('\\\\nas\\work\\Site'), 'Site')
  assert.equal(joinFolder('C:\\', 'a', 'b.md'), 'C:\\a\\b.md')
  assert.equal(joinFolder('/', 'a', 'b.md'), '/a/b.md')
  assert.ok(wholeDisk('d:/') && wholeDisk('/') && !wholeDisk('D:\\a'))
  for (const path of ['id:otto/1', 'site', 'C:', 'C:site', '~/site', '', undefined]) assert.ok(!absoluteFolder(path), path)
  assert.ok(climbs('C:\\a\\..\\b') && climbs('/a/../b') && !climbs('C:\\a..b'))
  assert.ok(insideFolder('c:/users/IVY/site/app', 'C:\\Users\\ivy\\Site'))
  assert.ok(!insideFolder('C:\\Users\\ivy\\Site-old', 'C:\\Users\\ivy\\Site'))
  assert.ok(!insideFolder('/Work/site', '/work'))
})

test('chats on a Windows gateway join the project whose folder they ran in', () => {
  const site = project('a', 'Site', 'C:\\Work\\Site\\'),
    other = project('b', 'Site', 'D:\\Clients\\Site')
  assert.equal(projectDirectory(site), 'C:\\Work\\Site')
  assert.equal(owningFolder('c:\\work\\site\\src', ['C:\\', 'C:\\Work\\Site', 'id:otto/a']), 'C:\\Work\\Site')
  const projects = savedProjects(['otto'], new Map([['otto', [site, other]]]))
  assert.deepEqual(projects.map((item) => item.suffix), ['Work/Site', 'Clients/Site'])
  const find = projectFinder(projects)
  assert.equal(find('otto', { id: '1', cwd: 'C:/Work/Site/src' }), 'C:\\Work\\Site')
  assert.equal(find('otto', { id: '2', cwd: 'C:\\Work\\Sites' }), 'home')
})

test('a changed file on Windows is found in the folder list, and never outside it', () => {
  const paths = ['desk.md', 'source/header.md']
  assert.equal(matchChange('C:\\Work\\Site\\source\\header.md', 'C:\\Work\\Site', paths), 'source/header.md')
  assert.equal(matchChange('c:/work/site/desk.md', 'C:\\Work\\Site\\', paths), 'desk.md')
  assert.equal(matchChange('source\\header.md', 'C:\\Work\\Site', paths), 'source/header.md')
  assert.equal(matchChange('header.md', 'C:\\Work\\Site', paths, 'C:\\Work\\Site\\source'), 'source/header.md')
  for (const path of ['D:\\Work\\Site\\desk.md', '..\\desk.md', 'C:\\Work\\Site\\..\\desk.md', 'C:\\Work\\Sites\\desk.md'])
    assert.equal(matchChange(path, 'C:\\Work\\Site', paths), undefined, path)
})

test('a page a Bot wrote on Windows is offered where it really is', () => {
  const wrote = (path: string, folder?: string) =>
    madePages({ id: 'a', role: 'tool', time: 0, text: '', name: 'write_file', args: JSON.stringify({ path }), result: '{"success":true}' }, folder)
  assert.deepEqual(wrote('/work/index.html'), ['/work/index.html'])
  assert.deepEqual(wrote('C:\\Work\\index.html'), ['C:\\Work\\index.html'])
  assert.deepEqual(wrote('site\\index.html', 'c:/Work'), ['C:\\Work\\site\\index.html'])
  assert.deepEqual(wrote('./site/index.html', 'C:\\Work'), ['C:\\Work\\site\\index.html'])
  for (const path of ['..\\index.html', 'C:\\Work\\..\\index.html', '\\index.html', 'C:index.html'])
    assert.deepEqual(wrote(path, 'C:\\Work'), [], path)
  // A Mac or Linux gateway still names no folder with a backslash.
  assert.deepEqual(wrote('site\\index.html', '/work'), [])
})

test('a file for a Windows gateway goes to its own upload folder', async () => {
  const calls: { method?: string; body?: unknown }[] = []
  const stage = stagedUpload(
    async (q) => {
      calls.push(q as never)
      return { path: 'C:\\Users\\ivy\\hermes' }
    },
    async ({ rawBody }) => ({ path: /name="path"\r\n\r\n([^\r]+)/.exec(rawBody!.toString())![1] }),
    () => true,
  )
  const staged = await stage({ profile: 'juno', name: 'plan.pdf', bytes: Buffer.from('Plan'), progress: () => {} })
  assert.match(staged!.path, /^C:\\Users\\ivy\\hermes\\\.dispatch-attachments\\[\w-]{36}\\plan\.pdf$/)
  staged!.release()
  assert.deepEqual(calls.at(-1)?.body, { path: staged!.path.slice(0, staged!.path.lastIndexOf('\\')), recursive: true })
})

test('files a Bot hands over on Windows open, pin and join a tile request', () => {
  const page = 'C:\\Users\\ivy\\Desk plan.html'
  assert.deepEqual(linkTarget(page), { kind: 'file', value: page })
  assert.deepEqual(linkTarget('file:///C:/Users/ivy/plan.html'), { kind: 'file', value: 'C:/Users/ivy/plan.html' })
  for (const other of ['C:plan.html', 'javascript:alert(1)', '..\\plan.html', 'vscode://file/C:/plan.html'])
    assert.equal(linkTarget(other), undefined, other)
  assert.deepEqual(fileLinks(`[Plan](${encodeURI(page)}) and [Notes](C:/Users/ivy/notes.md)`).map((f) => f.path), [
    page,
    'C:/Users/ivy/notes.md',
  ])
  const row = { id: 'a', role: 'assistant' as const, time: 0, text: '', files: [attachmentOf(page)] }
  assert.deepEqual(tileFiles(row), [page])
  assert.equal(pagePath('Done.\nMEDIA:C:\\Users\\ivy\\plan.html'), 'C:\\Users\\ivy\\plan.html')
  assert.equal(pagePath('It is in C:\\Users\\ivy\\plan.html.'), 'C:\\Users\\ivy\\plan.html')
  assert.equal(linkPaths('Saved to C:\\Users\\ivy\\notes.md.'), 'Saved to [notes.md](C:%5CUsers%5Civy%5Cnotes.md).')
  assert.equal(linkPaths('Open the C: drive or 3:30.'), 'Open the C: drive or 3:30.')
})
