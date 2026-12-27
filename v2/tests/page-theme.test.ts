import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { brightness, themeKey, themesFor } from '../src/shared/macTheme'
import {
  corners,
  looks,
  pageGround,
  pageSide,
  pageStyle,
  pageTheme,
  redraws,
  rootStyle,
  schemeStyle,
  standard,
  stillStyle,
  themedPage,
  validTheme,
  type AppLook,
} from '../src/shared/pageTheme'

const app = (extra: Partial<AppLook> = {}): AppLook => ({
  appearance: {},
  claw: false,
  dark: false,
  contrast: false,
  ...extra,
})
const css = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8')
const rule = (selector: string, from = 0) => {
  const start = css.indexOf(selector + ' {', from)
  assert.ok(start >= 0, selector)
  return css.slice(start, css.indexOf('}', start))
}
const value = (text: string, name: string) =>
  new RegExp(`\\s--${name}: ([^;]+);`).exec(text)?.[1] ?? assert.fail(name)

test('a tile gets the same colors as the app around it', () => {
  const blocks = {
    light: rule(':root', css.indexOf('/* Default light palette')),
    dark: rule(":root[data-theme='dark']"),
  }
  for (const side of ['light', 'dark'] as const)
    for (const [name, color] of Object.entries(standard[side]))
      assert.equal(value(blocks[side], name), color, side + name)
  for (const [look, sides] of Object.entries(looks))
    for (const name of ['pane', 'surface'] as const)
      assert.equal(
        value(rule(`:root[data-ui-look='${look}']`), name),
        `light-dark(${sides.light[name]}, ${sides.dark[name]})`,
      )
  assert.equal(value(css, 'radius-group'), corners.standard)
  for (const edge of ['soft', 'square'])
    assert.equal(value(rule(`:root[data-ui-corners='${edge}']`), 'radius-group'), corners[edge])
  const high = rule(":root[data-contrast='high']")
  const { colors } = pageTheme(app({ contrast: true }))
  const plain = (text: string) => text.replace('var(--text)', '#1c1c1c').replace('var(--pane)', '#fff')
  assert.equal(colors['muted-foreground'], plain(value(high, 'muted')))
  assert.equal(colors.border, plain(value(high, 'stroke')))
})

test('every theme hands a tile its own card, words and accent, and each reads', () => {
  const ratio = (a: string, b: string) => {
    const [x, y] = [brightness(a), brightness(b)].sort((m, n) => n - m)
    return (x + 0.05) / (y + 0.05)
  }
  const seen = new Set<string>()
  for (const claw of [false, true])
    for (const { id } of themesFor(claw))
      for (const dark of [false, true])
        for (const contrast of [false, true]) {
          const theme = pageTheme(app({ appearance: { [themeKey(claw)]: id }, claw, dark, contrast }))
          const { card, foreground, accent } = theme.colors
          assert.ok(ratio(foreground, card) >= 4.5, id)
          assert.ok(ratio(accent, card) >= 4.5, id)
          assert.equal(theme.dark, brightness(card) < 0.18, id)
          assert.ok(validTheme(JSON.parse(JSON.stringify(theme))), id)
          seen.add([card, foreground, accent].join())
        }
  assert.ok(seen.size > 20)
})

test('the page keeps its doctype, and its own rules come after the app’s', () => {
  assert.equal(
    themedPage('\uFEFF<!-- kit --> <!DOCTYPE html>\n<html>', 'x'),
    '\uFEFF<!-- kit --> <!DOCTYPE html><style id="hq-theme">x</style>\n<html>',
  )
  assert.equal(themedPage('<p>One</p>', 'x'), '<style id="hq-theme">x</style><p>One</p>')
  // Many comments and no doctype stay quick to read.
  const started = performance.now()
  themedPage('<!-- a -->'.repeat(20000), 'x')
  assert.ok(performance.now() - started < 1000)
})

test('a page that paints its own background gets words that read on it', () => {
  const night = pageTheme(app({ dark: true })),
    day = pageTheme(app())
  const own = (rules: string) => `<style>${rules}</style><p>Words</p>`
  for (const [html, expected] of [
    [own('body{background:#fff}'), 'light'],
    [own('body{margin:0;background-color:rgb(250, 249, 240)}'), 'light'],
    [own(':root{--bg:#101418}body{background:var(--bg)}'), 'dark'],
    [own('html,body{background:linear-gradient(#0b1222,#000)}'), 'dark'],
    ['<body class="x" style="background:black"><p>Words</p>', 'dark'],
    [own('/* body{background:#fff} */ @font-face{x:y} body{color:red}'), undefined],
    [own('body{background:transparent}'), undefined],
    [own('body{background:rgba(0,0,0,.05)}'), undefined],
    [own('.card{background:#fff;color:#111}'), undefined],
    [own(':root{--page:var(--card,#fff)}body{background:var(--page)}'), undefined],
    [own('@media print{body{background:#fff}}'), undefined],
  ] as const) {
    assert.equal(pageGround(html, true), expected, html)
    assert.equal(pageGround(html, false), expected, html)
    assert.equal(pageSide(html, night), expected ?? 'dark', html)
    assert.equal(pageSide(html, day), expected ?? 'light', html)
  }
  const both = own('body{background:#fff}@media (prefers-color-scheme: dark){body{background:#111}}')
  assert.equal(pageGround(both, true), 'dark')
  assert.equal(pageGround(both, false), 'light')
  assert.match(
    pageStyle(own('body{background:#fff}'), night),
    /--foreground:#1c1c1c;.*--card:#fff;.*color-scheme:light/,
  )
  assert.match(pageStyle(own('body{background:#fff}'), day), /--foreground:#1c1c1c;/)
})

test('a drawn page follows the theme, unless it was written only for white', () => {
  const night = pageTheme(app({ dark: true }))
  const draws = (script: string, style = '') => `<style>${style}</style><div></div><script>${script}</script>`
  assert.equal(pageSide(draws('draw()', 'body{color:var(--foreground,#111)}'), night, true), 'dark')
  assert.equal(pageSide(draws('document.body.textContent="12"'), night, true), 'dark')
  assert.equal(pageSide(draws('c.fillStyle="#333"'), night, true), 'light')
  assert.equal(pageSide(draws('draw()', '.name{color:#222}'), night, true), 'light')
})

test('a page is read the way it is written', () => {
  const [night, day] = [pageTheme(app({ dark: true })), pageTheme(app())]
  const sides = (html: string, run = false) => [pageSide(html, day, run), pageSide(html, night, run)].join()
  const css = (text: string) => `<style>${text}</style><p>Words</p>`
  const draw = '<script>draw()</script>'
  for (const [html, expected, run] of [
    // The side it says it is made for.
    [css(':root{color-scheme:light}'), 'light,light'],
    [css('html{color-scheme:only dark}'), 'dark,dark'],
    ['<meta name="color-scheme" content="light">' + css('p{margin:0}'), 'light,light'],
    [css(':root{color-scheme:light dark}'), 'light,dark'],
    [
      css(':root{color-scheme:light}@media (prefers-color-scheme:dark){:root{color-scheme:dark}}'),
      'light,dark',
    ],
    // Other ways to write a background.
    [css(':root{--background:0 0% 100%}body{background:hsl(var(--background))}'), 'light,light'],
    [css('body{background:oklch(0.98 0 0)}'), 'light,light'],
    [css('body{background:oklch(21% .01 260 / .9)}'), 'dark,dark'],
    [css('body{background:beige}'), 'light,light'],
    [css('body{background-image:linear-gradient(#fff,#eee)}'), 'light,light'],
    [css('body{background:#fff url(data:image/png;base64,AAAA)}'), 'light,light'],
    [css('body{background:var(--mine,rgb(10,12,20))}'), 'dark,dark'],
    [css('@layer base{:root{--card:#fff4e5}body{background:var(--card)}}'), 'light,light'],
    [css('body{background:linear-gradient(var(--card),var(--border))}'), 'light,dark'],
    // Written only for white.
    [css('body{color:#222}'), 'light,light'],
    [css('h1{color:navy}p{color:#444}'), 'light,light'],
    [css('body{color:#222}@media (prefers-color-scheme:dark){body{color:#eee}}'), 'light,dark'],
    [css('p{color:#d33}.badge{background:#2563eb;color:#111}'), 'light,dark'],
    [css('p{color:var(--foreground,#111)}'), 'light,dark'],
    [css(':root{--accent:#2563eb;--border:#e5e7eb}') + '<canvas></canvas>' + draw, 'light,light', true],
    [
      "<div></div><script>c=document.createElement('canvas');x.strokeStyle='black'</script>",
      'light,light',
      true,
    ],
    ["<svg></svg><script>line.setAttribute('stroke','black')</script>", 'light,light', true],
    [`<canvas></canvas><script>getPropertyValue('--foreground')</script>`, 'light,dark', true],
    [css('a{color:#222}').replace('Words', '<b style="color:#222">Words</b>'), 'light,light'],
    ['<p style="color:#222">Weather</p><button onclick="n()">Next</button>', 'light,light'],
    ['<font color="#333">Weather</font>', 'light,light'],
    ['<svg><text x="1" fill="#333">12</text></svg>', 'light,light'],
    [css('p{color:#333}.btn{color:#fff}.go{background:#2563eb}'), 'light,light'],
    [css('body{color:#1f2937}a{color:var(--accent,#2563eb)}'), 'light,light'],
    [css('body{color:#eee}.badge{color:#111}'), 'light,dark'],
    // White panels that leave their words to the app.
    [css('.card{background:#fff;padding:12px}'), 'light,light'],
    [css('tr:nth-child(even){background:#f4f4f4}'), 'light,light'],
    ['<div style="background:#fff">Words</div>', 'light,light'],
    [css('.card{background:var(--card)}.knob{background:#fff}'), 'light,dark'],
    [css('tr:hover{background:#f4f4f4}.track{height:6px;background:#e5e7eb}'), 'light,dark'],
    [css('.bar{background:#4caf50}'), 'light,dark'],
    // Colors worked out from others.
    [css(':root{color-scheme:light dark}body{background:light-dark(#fff,#111)}'), 'light,dark'],
    [css(':root{color-scheme:light}body{background:light-dark(#fff,#111)}'), 'light,light'],
    [css('body{background:light-dark(var(--a,#fff),rgb(1,2,3))}'), 'light,dark'],
    [css('body{background:color-mix(in srgb,#000 4%,white)}'), 'light,light'],
    [css('body{background:color-mix(in srgb,white 10%,#0b1222)}'), 'dark,dark'],
    [css('body{background:color-mix(in srgb,#fff 10%,transparent)}'), 'light,dark'],
    // A letter that is longer in lower case.
    ['<title>\u0130\u0130stanbul</title><style>body{background:#fff}</style><h1>Rolls</h1>', 'light,light'],
    // Words are not colors.
    ['<p>Order #1042</p>' + draw, 'light,dark', true],
    ['<p>&#8364;12</p>' + draw, 'light,dark', true],
  ] as [string, string, boolean?][])
    assert.equal(sides(html, run), expected, html)
})

test('a page on the other side gets that side’s whole set of colors', () => {
  const night = pageTheme(app({ dark: true }))
  const style = pageStyle('<style>body{background:#fff}</style>', night)
  for (const [name, value] of Object.entries({ card: '#fff', accent: '#1476dd', border: '#1c1c1c22' }))
    assert.ok(style.includes(`--${name}:${value};`), name)
})

test('an XML line before the doctype keeps the page in standards mode', () => {
  const page = '<?xml version="1.0"?>\n<!DOCTYPE html><p>x'
  assert.ok(themedPage(page, 'x').startsWith('<?xml version="1.0"?>\n<!DOCTYPE html><style'))
})

test('styles on the html and body tags stay with a page', () => {
  const page = `<!doctype html><html lang="en" style='color-scheme:dark'><body class="a > b" style="background:#0b1222;color:#eef">`
  assert.equal(rootStyle(page), ':root:root{color-scheme:dark}:root:root body{background:#0b1222;color:#eef}')
  assert.equal(pageSide('<p>Night</p><style>' + rootStyle(page) + '</style>', pageTheme(app())), 'dark')
  for (const style of [
    '}</style><script>',
    'color:red}p{color:blue',
    'background:url(https://example.com/a.png)',
  ])
    assert.equal(rootStyle(`<body style="${style}">`), '')
})

test('a color-scheme tag stays with a still page, and the page’s own styles beat it', () => {
  const [night, day] = [pageTheme(app({ dark: true })), pageTheme(app())]
  const tag = (says: string) => schemeStyle(`<meta name="color-scheme" content="${says}">`)
  assert.equal(tag('dark'), ':where(:root){color-scheme:dark}')
  assert.equal(tag('light dark'), ':where(:root){color-scheme:light dark}')
  assert.equal(tag('</style><b>'), '')
  assert.equal(schemeStyle('<p>One</p>'), '')
  const still = (says: string, own = '') => `<style>${own}</style><p>Night</p><style>${tag(says)}</style>`
  assert.equal(pageSide(still('dark'), day), 'dark')
  assert.equal(pageSide(still('light'), night), 'light')
  assert.equal(pageSide(still('dark', 'html{color-scheme:light}'), night), 'light')
})

test('a still page carries both sides of the theme, so the Mac going dark doesn’t load it again', () => {
  const sides = [pageTheme(app()), pageTheme(app({ dark: true }))] as const
  const style = stillStyle('<p>Rolls</p>', sides)
  assert.match(
    style,
    /light\)\{@layer hq-theme\{html\{--foreground:#1c1c1c.*dark\)\{@layer hq-theme\{html\{--foreground:#f5f5f5/,
  )
  assert.equal(style.split('{').length, style.split('}').length)
  assert.equal(stillStyle('<p>Rolls</p>', [sides[1], sides[1]]), pageStyle('<p>Rolls</p>', sides[1]))
})

test('no page can hold the app up', () => {
  const theme = pageTheme(app({ dark: true }))
  const big = (part: string) => part.repeat(Math.floor(1_900_000 / part.length))
  const start = performance.now()
  for (const html of [
    '<style>' + '@media x{'.repeat(6000),
    '<style>' + '@media x{'.repeat(6000) + '</style>',
    '<style>@media screen{' + 'a{b:c}'.repeat(130_000) + '}</style>',
    '<style>' + big('/* ') + '</style>',
    '<style>' + big('var(') + '</style>',
    '<style>body{background:' + big('var(--a,') + '</style>',
    '<style>' + big(':root{--a:var(--a)}') + '</style>',
    '<style>:root{--a:var(--a) var(--a)}body{background:var(--a)}</style>',
    '<style>body{background:' + big('light-dark(') + '</style>',
    '<style>' + big('p{color:color-mix(in srgb,#000 4%,white)}') + '</style>',
    big('<p style="color:#222;background:#fff">'),
    ...[
      '<text ',
      '<font ',
      '<body ',
      '<style>',
      '<script>',
      '<meta ',
      '<!--',
      '<?',
      ' style="',
      'color',
      '\t',
      '#',
      '"--',
    ].map(big),
  ]) {
    pageStyle(html, theme, true)
    redraws(html)
    themedPage(html, '')
  }
  const spent = performance.now() - start
  assert.ok(spent < 6000, `${Math.round(spent)} ms`)
})

test('a theme from another process can hold nothing but plain values', () => {
  const theme = pageTheme(app())
  assert.ok(validTheme(theme))
  for (const card of ['red}body{display:none', '#fff;x:y', 'url(https://example.com)', '</style><script>', 7])
    assert.ok(!validTheme({ ...theme, colors: { ...theme.colors, card } }))
  assert.ok(!validTheme({ ...theme, tokens: { color: 'red' } }))
  assert.ok(!validTheme({ ...theme, colors: {} }))
  assert.ok(!validTheme(null))
})
