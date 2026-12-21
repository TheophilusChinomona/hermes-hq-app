import { gatewaySkin, modeOf, type GatewayTheme, type ThemeRequest } from '../../src/shared/clawTheme'
import { record } from '../../src/shared/identity'
import { label, longField, parts, pick, pretty, rows, text, textField, toggle } from './fields'
import { body, row, screen, type Page } from './page'
import { jsonValue } from './configEditor'

export async function themes(p: Page) {
  p.watch('users.prefs.changed')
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
          ? 'These settings apply to your OpenClaw account. Use Appearance to follow the gateway on this Mac.'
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


export async function gatewayTheme(p: Page, save?: ThemeRequest['save']): Promise<GatewayTheme> {
  const catalog = await p.call('themes.list')
  const current = record(catalog.current)
  const entries = rows(catalog.themes)
  const writable = current.scope !== 'gateway' && p.can('themes.set', 'write')
  const builtin = (id: string) => !entries.some(t => t.id === id && t.source && t.source !== 'builtin')
  if (save !== undefined) {
    const id = text(save?.skin).slice(3)
    if (!writable || !modeOf(save?.mode) || !id || gatewaySkin(id) !== save.skin || !builtin(id) ||
        (entries.length && !entries.some(t => t.id === id)))
      throw Error('Choose an available built-in OpenClaw theme on a writable gateway.')
    const result = await p.call('themes.set', { id, mode: save.mode }, 'write')
    const applied = record(result.current)
    if (applied.id !== id || (applied.mode && applied.mode !== save.mode))
      throw Error('OpenClaw did not confirm the selected theme. Refresh to check it.')
    return { id, skin: save.skin, mode: save.mode, writable }
  }
  const id = text(current.id)
  return { id, mode: modeOf(current.mode), writable, skin: builtin(id) ? gatewaySkin(id) : undefined }
}
