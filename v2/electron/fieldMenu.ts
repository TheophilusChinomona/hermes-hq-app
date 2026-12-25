import type {
  BrowserWindow,
  ContextMenuParams,
  Menu,
  MenuItemConstructorOptions,
  WebContents,
} from 'electron'
import { uiText, type InterfaceLanguage } from '../src/shared/localization'

export type FieldMenuParams = Pick<
  ContextMenuParams,
  | 'isEditable'
  | 'misspelledWord'
  | 'dictionarySuggestions'
  | 'editFlags'
  | 'selectionText'
  | 'formControlType'
>
type Page = Pick<
  WebContents,
  | 'undo'
  | 'redo'
  | 'cut'
  | 'copy'
  | 'paste'
  | 'selectAll'
  | 'replaceMisspelling'
  | 'showDefinitionForSelection'
> & {
  learn(word: string): void
}

const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 24 ? line.slice(0, 23).trimEnd() + '…' : line
}

/** The standard Mac menu for a text field. Pages that open their own menu cancel the event first. */
export function fieldMenu(
  params: FieldMenuParams,
  page: Page,
  locale: InterfaceLanguage,
  mac: boolean,
): MenuItemConstructorOptions[] {
  if (!params.isEditable) return []
  const { editFlags: can, misspelledWord: word } = params
  const text = (label: string) => uiText(label, locale)
  const secret = params.formControlType === 'input-password'
  const menu: MenuItemConstructorOptions[] = []
  const line = () => {
    if (menu.length) menu.push({ type: 'separator' })
  }
  if (word && !secret) {
    const guesses = params.dictionarySuggestions.slice(0, 5)
    // A correction is typed text, never a mnemonic.
    for (const guess of guesses)
      menu.push({ label: guess.replaceAll('&', '&&'), click: () => page.replaceMisspelling(guess) })
    if (!guesses.length) menu.push({ label: text('No Guesses Found'), enabled: false })
    line()
    menu.push({ label: text('Learn Spelling'), click: () => page.learn(word) })
  }
  const selected = params.selectionText.trim()
  if (mac && selected && !secret) {
    line()
    menu.push({
      label: text('Look Up “%@”').replace('%@', () => short(selected)),
      click: () => page.showDefinitionForSelection(),
    })
  }
  line()
  menu.push(
    { label: text('Undo'), enabled: can.canUndo, click: () => page.undo() },
    { label: text('Redo'), enabled: can.canRedo, click: () => page.redo() },
    { type: 'separator' },
    { label: text('Cut'), enabled: can.canCut, click: () => page.cut() },
    { label: text('Copy'), enabled: can.canCopy, click: () => page.copy() },
    { label: text('Paste'), enabled: can.canPaste, click: () => page.paste() },
    { label: text('Select All'), enabled: can.canSelectAll, click: () => page.selectAll() },
  )
  if (mac && !secret) menu.push({ type: 'separator' }, { label: text('Services'), role: 'services' })
  return menu
}

/** Covers every HQ window and each page in the browser pane. */
export function bindFieldMenu(
  web: WebContents,
  electron: { Menu: typeof Menu; BrowserWindow: typeof BrowserWindow },
  locale: () => InterfaceLanguage,
  mac: boolean,
) {
  web.on('context-menu', (_event, params) => {
    const page: Page = {
      undo: () => web.undo(),
      redo: () => web.redo(),
      cut: () => web.cut(),
      copy: () => web.copy(),
      paste: () => web.paste(),
      selectAll: () => web.selectAll(),
      replaceMisspelling: (word) => web.replaceMisspelling(word),
      showDefinitionForSelection: () => web.showDefinitionForSelection(),
      learn: (word) => {
        web.session.addWordToSpellCheckerDictionary(word)
      },
    }
    const template = fieldMenu(params, page, locale(), mac)
    if (!template.length) return
    const own = electron.BrowserWindow.fromWebContents(web)
    const window = own ?? electron.BrowserWindow.getFocusedWindow() ?? undefined
    // The frame lets macOS add its own services for the selected text.
    electron.Menu.buildFromTemplate(template).popup({
      window,
      frame: params.frame ?? undefined,
      ...(own && params.menuSourceType === 'keyboard' ? { x: params.x, y: params.y } : {}),
    })
  })
}
