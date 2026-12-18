import { record, string } from '../../src/shared/identity'
import { filePreview } from './agentFiles'
import { bytes } from './systems'
import { label, longField, parts, rows, safe, text, textField, type Data } from './fields'
import { row, screen, type Page } from './page'
import { checkSessionReply, current } from './sessionCatalog'
import { keyOf } from './sessions'

const max = 160000
async function readFile(p: Page, sessionKey: string, path: string) {
  const reply = await p.call('sessions.files.get', { sessionKey, path })
  checkSessionReply(reply, sessionKey)
  const file = record(reply.file ?? reply)
  checkSessionReply(file, sessionKey)
  if ((file.path && file.path !== path) || file.missing === true)
    throw Error('This file changed. Reopen the session file list.')
  const hash = text(file.hash ?? reply.hash)
  const encoding = (text(file.contentEncoding ?? file.encoding) || 'utf8').toLowerCase()
  const plain =
    (!file.previewKind || file.previewKind === 'text') &&
    ['utf8', 'utf-8'].includes(encoding) &&
    typeof file.content === 'string'
  const mimeType = text(file.mimeType) || (file.previewKind === 'image' ? 'image/png' : '')
  const editable =
    !!hash && plain && safe(file.content, max) === file.content && !file.truncated && hash.length < 2048
  return {
    file: { ...file, mimeType, encoding: plain || encoding === 'base64' ? encoding : 'binary' },
    content: string(file.content),
    hash,
    editable,
  }
}
function detail(s: Data, path: string, name: string) {
  const sessionKey = keyOf(s)
  return screen(name, async (p) => {
    const { file, content, hash, editable } = await readFile(p, sessionKey, path)
    const edit =
      editable &&
      p.edit(
        'Edit session file',
        'sessions.files.set',
        [
          {
            ...longField('content', 'File contents', content, true, undefined, max),
            markdown: /\.(?:md|markdown)$/i.test(name),
          },
        ],
        'Update ' + path + ' in the gateway workspace for ' + sessionKey + '.',
        async (v) => {
          await current(p, sessionKey, s, true)
          const latest = await readFile(p, sessionKey, path)
          if (!latest.editable || latest.hash !== hash || latest.content !== content)
            throw Error('The file changed. Copy your edits before refreshing the gateway copy.')
          const result = await p.call(
            'sessions.files.set',
            { sessionKey, path, content: v.content, expectedHash: hash },
            'admin',
          )
          checkSessionReply(result, sessionKey)
          return text(record(result.file).hash ?? result.hash)
            ? 'Session file saved.'
            : 'The gateway returned no file version. Check the latest copy.'
        },
        {
          sensitive: true,
          validate: (v) => {
            if (v.content === content) throw Error('Change the file before saving.')
          },
        },
      )
    p.group('Session file', [
      row(path, edit ? 'Changes are checked against the version you opened.' : 'Read-only', edit),
    ])
    filePreview(p, file, name, 'sessions.files.get')
  })
}
export function sessionFiles(s: Data, path = '', search = '', touched = false) {
  const sessionKey = keyOf(s)
  return screen(touched ? 'Touched files' : 'Session files', async (p) => {
    const result = await p.call('sessions.files.list', {
      sessionKey,
      ...(search ? { search } : path ? { path } : {}),
    })
    checkSessionReply(result, sessionKey)
    const browser = record(result.browser)
    const browse = !touched && Array.isArray(browser.entries)
    if (!browse && path) throw Error('This folder is unavailable. Return to its parent.')
    const all = browse ? rows(browser.entries) : rows(result.files ?? result.entries)
    const list =
      browse || !search
        ? all
        : all.filter((item) =>
            label(item, 'workspacePath', 'path').toLowerCase().includes(search.toLowerCase()),
          )
    const reveal = p.operation(
      'Reveal on host',
      'sessions.files.reveal',
      [],
      'Open the workspace folder on the gateway’s machine.',
      { key: sessionKey },
      {
        sensitive: true,
        done: (d) =>
          d.ok === true
            ? 'Workspace opened on the gateway.'
            : 'Check whether the workspace opened on the gateway.',
      },
    )
    p.group('Workspace', [
      row(
        path || 'Files',
        parts(
          search ? 'Results for ' + search : '',
          browse ? 'Workspace' : 'Touched by this session',
          browser.truncated ? 'List shortened. Search to narrow the results.' : '',
        ),
        browse && p.link('Touched files', sessionFiles(s, '', '', true)),
        !browse && Array.isArray(browser.entries) && p.link('Browse workspace', sessionFiles(s)),
        p.link('Search files', (v) => sessionFiles(s, '', v.search, touched), [
          textField('search', 'Find a file', search),
        ]),
        reveal,
      ),
    ])
    p.group(
      browse ? 'Folder contents' : 'Session activity',
      list.length
        ? list.map((d) => {
            const handle = string(d.path)
            if (
              !handle ||
              handle.length > 8192 ||
              /[\x00-\x1f]/.test(handle) ||
              handle.split(/[\\/]/).includes('..')
            )
              return
            const name = text(d.name) || handle.split('/').at(-1) || handle
            const isFolder = d.kind === 'directory' || d.isDirectory === true
            return row(
              name,
              parts(
                (text(d.workspacePath) || handle) === name ? '' : text(d.workspacePath) || handle,
                bytes(d.size),
                d.missing
                  ? 'Missing'
                  : isFolder
                    ? 'Folder'
                    : d.sessionKind || d.kind || (d.touched ? 'Touched' : ''),
              ),
              !d.missing &&
                (isFolder
                  ? p.link('Open folder', sessionFiles(s, handle))
                  : p.can('sessions.files.get') && p.link('View file', detail(s, handle, name))),
            )
          })
        : [row('No matching files')],
    )
  })
}
