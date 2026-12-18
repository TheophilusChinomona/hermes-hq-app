import { record } from '../../src/shared/identity'
import { label, longField, parts, pick, pretty, rows, text, textField, toggle } from './fields'
import { body, row, screen, type Page } from './page'
import { jsonValue } from './configEditor'

export async function themes(p: Page) {
  const catalog = await p.call('themes.list')
  const current = record(catalog.current)
  const writable = current.scope !== 'gateway'
  const mode = pick('mode', 'Appearance', ['system', 'light', 'dark'], text(current.mode))
  const id = text(current.id)
  const look = record(current.appearance)
  const grant = 'write'
  p.group('OpenClaw Control UI', [
    row(
      id || 'Gateway theme',
      parts(
        current.mode,
        writable
          ? 'These settings apply to your OpenClaw account. This Mac keeps its own appearance.'
          : 'The gateway manages this appearance.',
      ),
      writable &&
        p.operation(
          'Edit appearance',
          'themes.set',
          [
            mode,
            textField('accent', 'Accent', look.accent, true, 'Leave empty to use the theme default.'),
            textField('fontUi', 'Interface font', look.fontUi, true),
            textField('fontChat', 'Chat font', look.fontChat, true),
          ],
          'Set your appearance on OpenClaw.',
          (v) => ({
            mode: v.mode,
            appearance: { accent: v.accent || null, fontUi: v.fontUi || null, fontChat: v.fontChat || null },
          }),
          { grant },
        ),
      writable &&
        p.operation(
          'Import theme',
          'themes.import',
          [
            textField('id', 'Theme ID', '', false, 'Use up to 64 letters, numbers, underscores and hyphens.'),
            longField('json', 'Definition JSON', '', false, 'Include the light or dark palette.', 128000),
            toggle('apply', 'Apply after import'),
            mode,
          ],
          'Save a custom theme on OpenClaw.',
          (v) => {
            const id = v.id.trim().toLowerCase()
            if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id))
              throw Error('Use a valid theme ID starting with a letter or number.')
            const definition = record(jsonValue(v.json))
            if (!definition.light && !definition.dark) throw Error('Include a light or dark palette.')
            const apply = v.apply === 'true'
            return {
              id,
              definition,
              apply,
              ...(apply && (v.mode === 'system' || definition[v.mode]) ? { mode: v.mode } : {}),
            }
          },
          { grant },
        ),
    ),
  ])
  p.group(
    'Available themes',
    rows(catalog.themes).map((t) => {
      const key = text(t.id)
      const name = label(t, 'name', 'label', 'id')
      return (
        !!key &&
        row(
          name,
          parts(key === id ? 'Active' : '', t.source, t.description),
          p.can('themes.get') &&
            p.link(
              'View definition',
              screen(name, async (page) => {
                const theme = await page.call('themes.get', { id: key })
                page.group('Theme details', [body(name, pretty(theme.definition ?? theme))])
              }),
            ),
          writable &&
            p.operation(
              'Apply theme',
              'themes.set',
              [mode],
              'Apply ' + name + ' to your OpenClaw account.',
              (v) => ({ id: key, mode: v.mode }),
              { grant },
            ),
        )
      )
    }),
  )
}
