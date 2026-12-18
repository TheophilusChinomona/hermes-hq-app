import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProjectGlyph } from '../src/components/ProjectGlyph'
import { projectIcons, projectStyles, styleNames } from '../src/icons/projects'

test('project styles have unique wire values and every symbol has desktop artwork', () => {
  const seen = new Set<string>()
  for (const style of styleNames) {
    for (const choice of projectStyles[style]) {
      assert(!seen.has(choice.name), choice.name)
      seen.add(choice.name)
      assert.equal(projectIcons.get(choice.name)?.style, style)
      const html = renderToStaticMarkup(createElement(ProjectGlyph, { name: choice.name }))
      if (style !== 'Emoji') assert.match(choice.name, /^[a-z0-9.]{1,64}$/)
      if (choice.glyph) assert.match(html, /<svg /, choice.name)
      else assert(html.includes(choice.label))
    }
  }
  assert.equal(renderToStaticMarkup(createElement(ProjectGlyph, { name: 'unknown.fill' })), '')
})

test('previous native symbols and desktop emoji remain available without migration', () => {
  for (const symbol of [
    'hammer.fill', 'wrench.and.screwdriver.fill', 'terminal.fill', 'chevron.left.forwardslash.chevron.right',
    'iphone', 'laptopcomputer', 'globe', 'server.rack', 'paintbrush.fill', 'sparkles', 'bolt.fill',
    'doc.text.fill', 'book.fill', 'chart.bar.fill', 'banknote.fill', 'cart.fill', 'house.fill',
    'leaf.fill', 'music.note', 'gamecontroller.fill', 'camera.fill', 'lock.shield.fill', 'flame.fill', 'star.fill',
  ]) assert(projectIcons.has(symbol), symbol)
  for (const emoji of ['📁', '📚', '💡', '🛠️', '🌱', '🎨', '💻', '⭐']) {
    assert.equal(projectIcons.get(emoji)?.style, 'Emoji')
  }
})
