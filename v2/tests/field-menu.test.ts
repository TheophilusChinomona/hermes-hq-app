import test from 'node:test'
import assert from 'node:assert/strict'
import { bindFieldMenu, fieldMenu, type FieldMenuParams } from '../electron/fieldMenu'
import type { InterfaceLanguage } from '../src/shared/localization'

const flags = {
  canUndo: true,
  canRedo: false,
  canCut: true,
  canCopy: true,
  canPaste: true,
  canDelete: true,
  canSelectAll: true,
  canEditRichly: false,
}
const field: FieldMenuParams = {
  isEditable: true,
  misspelledWord: '',
  dictionarySuggestions: [],
  editFlags: flags,
  selectionText: '',
  formControlType: 'text-area',
}
function page() {
  const calls: string[] = []
  const add = (name: string) => (word?: string) => {
    calls.push(word ? name + ':' + word : name)
  }
  return {
    calls,
    page: {
      undo: add('undo'),
      redo: add('redo'),
      cut: add('cut'),
      copy: add('copy'),
      paste: add('paste'),
      selectAll: add('all'),
      replaceMisspelling: add('replace'),
      learn: add('learn'),
      showDefinitionForSelection: add('look'),
    },
  }
}
const names = (params: Partial<FieldMenuParams>, mac = true, locale: InterfaceLanguage = 'en') =>
  fieldMenu({ ...field, ...params }, page().page, locale, mac)
    .filter((i) => i.type !== 'separator')
    .map((i) => i.label)
const edits = ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select All']

test('A text field offers spelling fixes, Learn Spelling, Look Up, edits and Services', () => {
  const { calls, page: web } = page()
  const menu = fieldMenu(
    {
      ...field,
      misspelledWord: 'recieve',
      dictionarySuggestions: ['receive', 'relieve'],
      selectionText: 'recieve',
    },
    web,
    'en',
    true,
  )
  assert.deepEqual(
    menu.filter((i) => i.type !== 'separator').map((i) => i.label),
    ['receive', 'relieve', 'Learn Spelling', 'Look Up “recieve”', ...edits, 'Services'],
  )
  for (const item of menu) (item.click as (() => void) | undefined)?.()
  assert.deepEqual(calls, [
    'replace:receive',
    'replace:relieve',
    'learn:recieve',
    'look',
    'undo',
    'redo',
    'cut',
    'copy',
    'paste',
    'all',
  ])
  assert.equal(menu.find((i) => i.label === 'Redo')?.enabled, false)
  assert.equal(menu.at(-1)?.role, 'services')
  assert.notEqual(menu[0].type, 'separator')
})

test('Plain fields, other systems, passwords and pages keep only what applies', () => {
  assert.deepEqual(names({}), [...edits, 'Services'])
  assert.deepEqual(names({ selectionText: 'proof' }, false), edits)
  assert.deepEqual(
    names({
      misspelledWord: 'hunter',
      dictionarySuggestions: ['hunt'],
      selectionText: 'x',
      formControlType: 'input-password',
    }),
    edits,
  )
  assert.deepEqual(names({ isEditable: false, selectionText: 'proof' }), [])
  assert.equal(names({ misspelledWord: 'qqx' })[0], 'No Guesses Found')
  assert.equal(
    names({ selectionText: 'A much longer sentence\nthan fits' })[0],
    'Look Up “A much longer sentence…”',
  )
  assert.deepEqual(names({}, false, 'zh-Hans'), ['撤销', '重做', '剪切', '复制', '粘贴', '全选'])
})

test('The menu opens over the clicked window and never on read-only text', () => {
  let listen: (event: unknown, params: unknown) => void = () => {}
  const opened: unknown[] = []
  const web = {
    on: (_: string, run: typeof listen) => {
      listen = run
    },
  }
  const window = { id: 1 }
  const electron = {
    Menu: {
      buildFromTemplate: (items: unknown[]) => ({
        popup: (options: unknown) => opened.push([items.length, options]),
      }),
    },
    BrowserWindow: { fromWebContents: () => window, getFocusedWindow: () => null },
  }
  bindFieldMenu(web as never, electron as never, () => 'en', false)
  listen({}, { ...field, isEditable: false })
  assert.equal(opened.length, 0)
  listen({}, { ...field, x: 4, y: 9, menuSourceType: 'keyboard', frame: null })
  listen({}, { ...field, x: 4, y: 9, menuSourceType: 'mouse', frame: null })
  assert.deepEqual(opened, [
    [7, { window, frame: undefined, x: 4, y: 9 }],
    [7, { window, frame: undefined }],
  ])
})
