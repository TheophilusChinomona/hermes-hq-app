import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FORMS,
  HQ_COLORS,
  HQ_FORMS,
  ICON_HEAD,
  OFFERED_THEMES,
  OUTLINES,
  PATTERNS,
  SHAPES,
  defaultHead,
  themed,
  type Head,
} from '../src/hq/heads/head'
import { headInk, headMarkup, headSvg } from '../src/hq/heads/render'
import { hqSwatch } from '../src/hq/heads/hq'
import type { FaceActivity } from '../src/shared/faceActivity'

test('native drawings are reproducible and references stay inside their own picture', () => {
  const base = defaultHead('sage')
  const drawings = new Set<string>()
  for (const theme of OFFERED_THEMES) {
    const head = themed(base, theme)
    const a = headMarkup(head, 'left')
    const b = headMarkup(head, 'right')
    assert.equal(a, headMarkup(structuredClone(head), 'left'))
    assert.equal(a, b.replaceAll('dhright-', 'dhleft-'))
    assert.doesNotMatch(a, /NaN|undefined|Infinity/)
    const ids = Array.from(a.matchAll(/ id="([^"]+)"/g), ([, id]) => id)
    assert.equal(ids.length, new Set(ids).size)
    for (const [, reference] of a.matchAll(/url\(#([^)]+)\)/g)) {
      assert.ok(ids.includes(reference), reference)
      assert.ok(!b.includes(reference), reference)
    }
    drawings.add(a)
  }
  assert.equal(drawings.size, OFFERED_THEMES.length)
})

test('the face editor renders the native silhouettes and lamp patterns at small and large sizes', () => {
  for (const size of [24, 108]) {
    function different(heads: Head[]) {
      const markup = heads.map((head) => headMarkup(head, 'sample', { size }))
      for (const drawing of markup) assert.doesNotMatch(drawing, /NaN|undefined|Infinity/)
      assert.equal(new Set(markup).size, heads.length)
    }
    different(OUTLINES.map((form) => ({ ...ICON_HEAD, theme: 'matrix', form })))
    different(HQ_FORMS.map((form) => ({ ...ICON_HEAD, theme: 'hq', form })))
    different(FORMS.map((form) => ({ ...ICON_HEAD, theme: 'shape', form })))
    different(PATTERNS.map((pattern) => ({ ...ICON_HEAD, theme: 'dots', pattern })))
    different(SHAPES.map((shape) => ({ ...ICON_HEAD, shape })))
  }
})

test('HQ keeps the accent away from small avatars and Dots always has an expression', () => {
  const head = defaultHead('default')
  assert.match(headMarkup(head, 'test', { size: 32 }), /class="dh-accent"/)
  assert.doesNotMatch(headMarkup(head, 'test', { size: 24 }), /dh-accent/)
  assert.doesNotMatch(headMarkup({ ...head, accentDot: false }, 'test'), /dh-accent/)
  for (const form of HQ_FORMS) {
    const plain = { ...defaultHead('studio'), form }
    assert.doesNotMatch(headMarkup(plain, 'test', { size: 108 }), /dh-accent|<mask/)
    assert.match(headMarkup({ ...plain, accentDot: true }, 'test', { size: 108 }), /dh-accent/)
  }
  for (const pattern of PATTERNS) {
    const dots = { ...themed(head, 'dots'), pattern, eyes: false }
    for (const size of [24, 108]) {
      const idle = headMarkup(dots, 'test', { size })
      assert.match(idle, /class="dh-face"/)
      assert.match(idle, /class="dh-lamps"/)
      assert.equal(idle, headMarkup({ ...dots, eyes: true, seed: 5 }, 'test', { size }))
    }
  }
})

test('the HQ swatches and faces use the same six More icon tokens and adaptive Ink', () => {
  const tokens = ['--more-indigo', '--blue', '--more-teal', '--positive', '--more-orange', '--more-pink']
  assert.equal(HQ_COLORS.length, tokens.length + 1)
  for (const [index, color] of HQ_COLORS.entries()) {
    const tint = color === 'ink' ? 'light-dark(#000000, #ffffff)' : 'var(' + tokens[index] + ','
    const svg = headSvg({ ...defaultHead('default'), color, accentDot: false })
    assert.ok(hqSwatch(color).startsWith('linear-gradient') && hqSwatch(color).includes(tint), color)
    assert.equal(svg.match(/<stop /g)?.length, 4)
    assert.ok(svg.includes(tint), color)
  }
})

test('v1 draws only the normal eyes and retains the original values on the profile', () => {
  for (const theme of OFFERED_THEMES) {
    const head = themed(ICON_HEAD, theme)
    const legacy: Head = {
      ...head,
      blush: true,
      mouth: 'cat',
      hat: 'crown',
      specs: 'shades',
      look: 'hearts',
      face: 'wink',
    }
    assert.equal(headSvg(legacy), headSvg(head))
    assert.equal(legacy.hat, 'crown')
    assert.equal(legacy.face, 'wink')
  }
  assert.equal(headInk(ICON_HEAD), '#0A0A0A')
  assert.equal(headInk({ ...ICON_HEAD, color: 'paper' }), '#E7E1D3')
  assert.equal(headInk({ ...ICON_HEAD, color: 'butter' }), headInk({ ...ICON_HEAD, color: 'peach' }))
})

test('Matrix activities have separate light effects and eye poses, with a still idle face', () => {
  const head = themed(ICON_HEAD, 'matrix')
  const poses: FaceActivity[] = [
    'thinking',
    'reading',
    'searching',
    'running',
    'writing',
    'browsing',
    'messaging',
    'creating',
    'replying',
    'asking',
    'success',
    'failure',
  ]
  const markup = poses.map((pose) => headMarkup(head, 'sample', { pose }))
  assert.equal(new Set(markup).size, poses.length)
  assert.ok(markup.every((svg) => svg.includes('dh-slits') && svg.includes('dh-flare')))
  assert.doesNotMatch(headMarkup(head, 'sample'), /dh-flare/)
  assert.notEqual(headMarkup(head, 'sample'), headMarkup(head, 'sample', { front: true }))
})

test('untrusted face fields cannot contribute markup, styles, external references or event handlers', () => {
  const markup = '"><image href="https://example.test" onload="bad()"/><script>bad()</script>'
  for (const theme of OFFERED_THEMES) {
    const raw = Object.fromEntries(Object.keys(ICON_HEAD).map((key) => [key, markup]))
    const head = { ...raw, theme } as Head
    const drawing = headMarkup(head, 'photo')
    assert.doesNotMatch(drawing, /example\.test|onload|script|<image|href=|bad\(\)|NaN|undefined/)
  }
  const glyph = { ...ICON_HEAD, theme: 'glyph' as const, glyph: '🌳' + markup }
  assert.match(headSvg(glyph), />🌳<\/text>/)
  assert.doesNotMatch(headSvg(glyph), /example\.test|<image|<script/)
})
