import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import test from 'node:test'
import postcss from 'postcss'

const tokens = 'src/tokens.css'
const styles = globSync('src/**/*.css', { exclude: ['src/hq/**'] }).map((file) => ({
  file: file.replaceAll('\\', '/'),
  css: postcss.parse(readFileSync(file, 'utf8'), { from: file }),
}))

test('temporary status messages stay behind open menus', () => {
  const base = styles.find(({ file }) => file === 'src/base.css')!.css
  const layers = new Map<string, number>()
  base.walkRules(/^\.(menu|toast)$/, (rule) => {
    rule.walkDecls('z-index', (decl) => {
      layers.set(rule.selector, Number(decl.value))
    })
  })
  assert(layers.get('.menu')! > layers.get('.toast')!)
})

test('light and dark themes provide the same named roles', () => {
  const palette = styles.find(({ file }) => file === tokens)!.css
  const themes = new Map<string, Set<string>>()
  palette.walkDecls('color-scheme', (scheme) => {
    const roles = new Set<string>()
    scheme.parent!.walkDecls(/^--/, ({ prop }) => {
      assert(!roles.has(prop), `Duplicate ${scheme.value} role ${prop}`)
      roles.add(prop)
    })
    themes.set(scheme.value, roles)
  })
  assert(themes.get('light')?.has('--pane'))
  assert.deepEqual(themes.get('dark'), themes.get('light'))
})

test('styles use defined variables, the shared palette and type scale', () => {
  // These are provided by the shell, avatar and voice controls at render time.
  const defined = new Set([
    '--rail-width',
    '--info-width',
    '--browser-width',
    '--bot-color',
    '--blink',
    '--level',
  ])
  for (const { css } of styles) {
    css.walkDecls(/^--/, ({ prop }) => {
      defined.add(prop)
    })
  }

  const issues: string[] = []
  for (const { file, css } of styles) {
    css.walkDecls((decl) => {
      const { prop, value, parent } = decl
      const report = (hint: string) => issues.push(`${file}:${decl.source?.start?.line}  ${decl} — ${hint}`)
      for (const [, name] of value.matchAll(/var\(\s*(--[\w-]+)/g)) {
        if (!defined.has(name)) report(`undefined variable ${name}`)
      }
      if (file === tokens) return

      // The transcript mask encodes opacity stops. It paints no UI color.
      if (prop !== 'mask-image') {
        const literal = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|(?:ok)?l(?:ab|ch)|color)\(/i
        const paint = /^(?:(?:background|border|outline)(?:-color)?|color|fill|stroke)$/
        const neutral = /^(?:0|none|inherit|currentcolor|(?:[\d.]+px solid )?transparent)$/i
        if (literal.test(value) || (paint.test(prop) && !value.includes('var(') && !neutral.test(value))) {
          report('use a color role from src/tokens.css')
        }
      }
      if (parent?.type === 'atrule' && parent.name === 'font-face') return
      if (value === 'inherit') return
      if (/^font(?:-family)?$/.test(prop) && !/var\(--(?:font|mono)\)$/.test(value)) {
        report('use the shared font stacks')
      }
      if (/^font(?:-size)?$/.test(prop) && !/var\(--type-/.test(value) && !/^[\d.]+em$/.test(value)) {
        report('use the shared type scale or a relative em size')
      }
    })
  }
  assert.deepEqual(issues, [])
})
