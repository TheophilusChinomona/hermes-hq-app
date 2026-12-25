import assert from 'node:assert/strict'
import test from 'node:test'
import { onThisComputer, thisComputer, keysHere } from '../src/shared/computer'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { desktopThemeFailure } from '../src/shared/desktopThemes'
import { voiceHelp } from '../src/shared/voiceHelp'
import { phoneGuideSetup, phoneGuideUse } from '../src/shared/phoneGuide'
import { browserInstallPrompt, browserUpdatePrompt } from '../src/shared/browserSetup'
import { installByHandPrompt, installPrompt } from '../src/shared/addOns'
import catalog from '../src/shared/chinese.json'

test('Windows and Linux are called this computer, and a Mac keeps its name', () => {
  const muted = 'Only on this Mac. Approval requests still notify you.'
  assert.equal(onThisComputer(muted, 'darwin'), muted)
  assert.equal(onThisComputer(muted, 'win32'), 'Only on this computer. Approval requests still notify you.')
  assert.equal(
    onThisComputer('This Mac reminds you at that time.', 'linux'),
    'This computer reminds you at that time.',
  )
  assert.equal(
    onThisComputer('Every request, in this Mac’s log.', 'win32'),
    'Every request, in this computer’s log.',
  )
  assert.equal(onThisComputer('This Mac'), thisComputer())
  for (const text of [
    muted,
    'This Mac reminds you at that time.',
    'This dismissal could not be saved on this Mac.',
  ])
    assert.ok(onThisComputer(text, 'win32') in catalog, text)
})

test('every sentence about this device has its Windows and Linux wording in Chinese', () => {
  const said = new Set<string>()
  const read = (folder: string) => {
    for (const row of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, row.name)
      if (row.isDirectory()) read(path)
      else if (/\.tsx?$/.test(row.name))
        for (const part of readFileSync(path, 'utf8')
          .split(/\b(?:computerText|onThisComputer)\(/)
          .slice(1)) {
          // The words inside the call, however many lines it takes.
          let open = 1
          let end = 0
          for (; end < part.length && open; end++) open += part[end] === '(' ? 1 : part[end] === ')' ? -1 : 0
          for (const [, , text] of part.slice(0, end).matchAll(/(['"])((?:(?!\1).)*\bMac\b(?:(?!\1).)*)\1/g))
            said.add(text)
        }
    }
  }
  read(fileURLToPath(new URL('../src', import.meta.url)))
  read(fileURLToPath(new URL('../electron', import.meta.url)))
  for (const status of [401, 404]) said.add(desktopThemeFailure(status))
  for (const { body } of [...voiceHelp('memo', true), ...phoneGuideSetup, ...phoneGuideUse])
    if (/\bMac\b/.test(body)) said.add(body)
  assert.ok(said.size > 15, String(said.size))
  for (const text of said) {
    const other = onThisComputer(text, 'win32')
    assert.doesNotMatch(other, /\bMac\b/, text)
    assert.ok(other in catalog, other)
  }
})

test('a request to a Bot names the app and device it came from', () => {
  for (const text of [browserInstallPrompt, browserUpdatePrompt, installPrompt, installByHandPrompt]) {
    assert.equal(onThisComputer(text, 'darwin'), text)
    assert.match(onThisComputer(text, 'win32'), /my computer/)
    assert.doesNotMatch(onThisComputer(text, 'win32'), /my Mac|the Mac app/)
  }
})

test('Mac shortcuts in labels read as Windows keys', () => {
  assert.equal(keysHere('⌥ ⇧ ⌘ N', 'darwin'), '⌥ ⇧ ⌘ N')
  for (const [mac, windows] of [
    ['⌘ F', 'Ctrl+F'],
    ['⌥ ⇧ ⌘ N', 'Ctrl+Alt+Shift+N'],
    ['⌃⌘E', 'Ctrl+Alt+E'],
    ['Go back (⌘[)', 'Go back (Ctrl+[)'],
    ['Send with ⌘ Return', 'Send with Ctrl+Enter'],
    ['⌘+', 'Ctrl++'],
    ['Return', 'Return'],
  ])
    assert.equal(keysHere(mac, 'win32'), windows)
})
