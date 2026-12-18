import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  bubbleFinish,
  chooseTheme,
  colorKey,
  desktopKey,
  messageColors,
  messagePresets,
  presentation,
  radius,
  ratio,
  resetTheme,
  roles,
  selectedTheme,
  themeKey,
  themesFor,
  toggleDesktop,
  validColor,
} from '../src/shared/macTheme'
import { allowedSetting } from '../src/shared/sync'

test('all shipped Mac palettes have readable type on every surface in both appearances and looks', () => {
  let count = 0
  for (const claw of [false, true]) {
    const choices = themesFor(claw)
    assert.equal(choices.length, claw ? 32 : 21)
    assert.equal(choices.filter((s) => s.primary).length, 1)
    assert.equal(new Set(choices.map((s) => s.id)).size, choices.length)
    for (const option of choices)
      for (const kind of ['native', 'desktop'] as const)
        for (const scheme of ['dark', 'light'] as const) {
          count++
          const colors = option[kind][scheme]
          assert.ok(Object.values(colors).every(validColor))
          for (const high of [true, false]) {
            const tokens = roles(colors, high)
            for (const bg of [colors.page, colors.sidebar, colors.surface, colors.pop, colors.bubble])
              for (const fg of [
                colors.text,
                tokens['--blue'],
                tokens['--positive'],
                tokens['--danger'],
                tokens['--muted'],
              ])
                assert.ok(ratio(bg, fg) >= 4.5, [option.id, scheme, kind, bg, fg].join(' '))
            const message = messageColors({}, 'rowan', scheme === 'dark', '#353535', colors)!
            assert.ok(ratio(message.foreground, message.background) >= 4.5)
          }
        }
  }
  assert.equal(count, 212)
})
test('Hermes and OpenClaw selections stay independent and only a deliberate Hermes choice replaces the previous skin', () => {
  const initial = {
    'hqn.theme.chosen': 'migrated',
    'hqn.theme.skin': 'ios',
    'hqn.theme.openClawSkin': 'oc-knot',
  }
  assert.equal(chooseTheme(initial, false, 'oc-knot'), initial)
  const portal = chooseTheme(initial, true, 'portal')
  assert.equal(selectedTheme(portal, true)?.id, 'portal')
  assert.equal(selectedTheme(portal, false)?.id, 'ios')
  for (const theme of themesFor(false)) {
    for (const dark of [false, true]) {
      const hermes = chooseTheme({}, false, theme.id)
      const claw = chooseTheme({}, true, theme.id)
      for (const desktop of [false, true]) {
        assert.deepEqual(presentation(toggleDesktop(claw, desktop, true), true, dark, false),
          presentation(toggleDesktop(hermes, desktop, false), false, dark, false), theme.id)
      }
    }
  }
  assert.equal(chooseTheme(initial, false, 'var(--text)'), initial)
  const one = toggleDesktop(initial, true, false)
  assert.equal(one['hqn.theme.skinBeforeLook'], 'ios')
  assert.equal(selectedTheme(one, false)?.id, 'nous')
  assert.deepEqual(toggleDesktop(one, false, false), initial)
  const claw = chooseTheme(one, true, 'oc-beacon')
  assert.equal(selectedTheme(claw, true)?.id, 'oc-beacon')
  assert.equal(claw['hqn.theme.chosen'], 'migrated')
  const explicit = chooseTheme(claw, false, 'portal')
  assert.equal(explicit['hqn.theme.chosen'], 'picked')
  assert.equal(toggleDesktop(explicit, false, false)[themeKey(false)], 'portal')
  assert.equal(resetTheme(explicit, false, true)[themeKey(true)], 'oc-beacon')
  assert.equal(selectedTheme({ [themeKey(true)]: 'nous' }, true)?.id, 'nous')
  assert.equal(selectedTheme({}, false), undefined)
})
test('desktop radius, Portal shapes, joined corners and legacy glass survive switches and reset independently', () => {
  for (const value of [-1, NaN, Infinity, '12', 25, true, {}]) assert.equal(radius(value, 24), undefined)
  const values = {
    'hqn.theme.bubbleCorners': 22,
    'hqn.theme.glassBubbles': true,
    'hqn.theme.skin': 'portal',
    'hqn.theme.desktopComposer': 'glass',
  }
  const regular = presentation(values, false, false, false)
  assert.equal(regular.bubble, 22)
  assert.equal(regular.finish, 'glass')
  assert.equal(bubbleFinish({ ...values, 'hqn.theme.bubbleStyle': 'card' }), 'card')
  const desktop = toggleDesktop(values, true, false)
  const look = presentation(desktop, false, true, false)
  assert.equal(look.surface, 6)
  assert.equal(look.overrides['--radius-composer'], '12px')
  assert.equal(look.composer, 'glass')
  assert.equal(look.plain, true)
  assert.equal(look.finish, 'solid')
  const square = presentation(
    { ...desktop, 'hqn.theme.desktopRadius': 9, 'hqn.theme.desktopCorners': 0 },
    false,
    true,
    true,
  )
  assert.equal(square.surface, 9)
  assert.equal(square.plain, false)
  assert.equal(square.overrides['--radius-join'], '0px')
  assert.equal(square.overrides['--radius-composer'], '0px')
  assert.equal(presentation(toggleDesktop(desktop, false, false), false, true, false).bubble, 22)
  assert.deepEqual(resetTheme(values, false), { [themeKey(false)]: 'portal' })
  assert.deepEqual(presentation({}, false, true, false).overrides, {})
})
test('Bot face and custom colors win only for the selected Bot and never insert raw preference text in CSS', () => {
  const values = { [colorKey()]: 'indigo', [colorKey('rowan')]: 'face' }
  assert.ok(allowedSetting(colorKey('rowan')))
  assert.equal(messageColors(values, 'rowan', true, '#263841')?.background, '#263841')
  assert.equal(messageColors(values, 'summer', true, '#263841')?.background, messagePresets.indigo[1])
  assert.equal(messageColors({ ...values, [desktopKey]: true }, 'summer', true, '#263841'), undefined)
  for (const value of Object.keys(messagePresets).concat('#FFFFFF', '#54F6C1')) {
    const message = messageColors({ [colorKey()]: value }, 'summer', false, '#263841')!
    assert.ok(ratio(message.background, message.foreground) >= 4.5)
  }
  for (const value of ['#fav', 'red;display:none', 'constructor', 'toString', 'url(test)', {}, [1]]) {
    assert.equal(messageColors({ [colorKey()]: value } as any, 'rowan', false, '#263841'), undefined)
  }
  assert.deepEqual(resetTheme(values, false, true), { [colorKey('rowan')]: 'face' })
})
