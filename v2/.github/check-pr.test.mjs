import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkPR, reviewPR } from './check-pr.mjs'

const template = readFileSync(new URL('./pull_request_template.md', import.meta.url), 'utf8').replaceAll(
  '\r',
  '',
)
const review = template
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace('## Change', '## Change\nMake the theme follow system appearance.')
  .replace('## Simplicity', '## Simplicity\nReuse the existing Theme picker.')
  .replace('## Design evidence', '## Design evidence\nCompare the same fictional chat in both themes.')
  .replace('## Verification', '## Verification\nAppearance passed on all three devices.')
  .replaceAll('- [ ]', '- [x]')
  .replace('\n- Desktop |\n', '\n- Desktop | settings | Settings → Appearance\n')
  .replace('\n- iPhone |\n', '\n- iPhone | settings | More → Settings → Appearance\n')
  .replace('\n- iPad |\n', '\n- iPad | settings | More → Settings → Appearance\n')

function desktop(route) {
  return review.replace('settings | Settings → Appearance', route)
}

test('the route examples in CONTRIBUTING pass in the real template', () => {
  const guide = readFileSync(new URL('../CONTRIBUTING.md', import.meta.url), 'utf8').replaceAll('\r', '')
  const examples = [...guide.matchAll(/```md\n(- Desktop \| [\s\S]*?)\n```/g)]
  assert.ok(examples.length >= 2)
  for (const [, routes] of examples) {
    const body = review.replace(
      /## Navigation[\s\S]*?## Simplicity/,
      '## Navigation\n' + routes + '\n\n## Simplicity',
    )
    assert.deepEqual(checkPR(body), [])
  }
})

test('a filled template passes, instructions and unchecked boxes do not count', () => {
  assert.deepEqual(checkPR(review.replaceAll('\n', '\r\n')), [])
  assert.ok(checkPR(null).length)
  assert.ok(checkPR(template).length)
  assert.equal(checkPR(review.replaceAll('- [x]', '- [ ]')).length, 3)
  for (const title of ['Change', 'Navigation', 'Simplicity', 'Design evidence', 'Verification']) {
    assert.ok(checkPR(review.replace('## ' + title, '## Missing')).length, title)
  }
  assert.ok(checkPR(review.replace('Appearance passed on all three devices.', '')).length)
  assert.ok(
    checkPR(review.replace('Compare the same fictional chat in both themes.', '<!-- example -->')).length,
  )
  assert.ok(checkPR(review + '\n## Navigation\nNo UI change — Internal only.').length)
})

test('internal changes need a reason and results, with evidence for UI files', () => {
  const internal =
    '## Change\nFix CI\n## Navigation\nNo UI change — Runs in Actions only.\n## Verification\nTested locally.'
  assert.deepEqual(checkPR(internal, ['.github/workflows/hq-review.yml', 'DESIGN.md']), [])
  assert.ok(checkPR(internal.replace('Runs in Actions only.', 'TBD')).length)
  assert.ok(checkPR(internal.replace('Tested locally.', '')).length)
  for (const file of [
    'src/components/Message.tsx',
    'src/icons/places.ts',
    'src/base.css',
    'src/rail.ts',
    'src/shared/rail.ts',
    'src/shared/macTheme.ts',
    'src/shared/macPalettes.json',
    'native/PhoneDock.swift',
    'native/ios-more.patch',
    'tests/design.spec.ts-snapshots/example.png',
  ]) {
    assert.match(checkPR(internal, [file]).join(' '), /Design evidence/, file)
    assert.deepEqual(
      checkPR(internal + '\n## Design evidence\nThe same fixture rendered identically.', [file]),
      [],
    )
  }
})

test('configuration must have the right parent and fit the device budget', () => {
  for (const [from, to] of [
    ['Settings → Appearance', 'More → Settings → Appearance'],
    ['Settings → Appearance', 'Settings → Settings navigation → Appearance'],
    ['More → Settings → Appearance', 'More → App → Appearance'],
    ['More → Settings → Appearance', 'More → Settings → Display → Appearance'],
    ['More → Settings → Appearance', 'More → Settings → '],
    ['- iPhone | settings | More → Settings → Appearance', ''],
    [
      '- iPhone | settings | More → Settings → Appearance',
      '- iPhone | detail | Settings → Appearance → App Icon',
    ],
  ])
    assert.ok(checkPR(review.replace(from, to)).length, to)
})

test('route counts distinguish compact Settings, contextual actions and zero navigation', () => {
  assert.deepEqual(reviewPR(review).counts, [
    { device: 'Desktop', kind: 'settings', count: 2, compact: 3 },
    { device: 'iPhone', kind: 'settings', count: 3, compact: undefined },
    { device: 'iPad', kind: 'settings', count: 3, compact: undefined },
  ])
  const examples = [
    ['index | More', 1],
    ['index | Settings', 1, 2],
    ['work | More -> Tasks', 2],
    ['detail | More → Tasks → Due date', 3],
    ['detail | Settings → Appearance → App look', 3, 4],
    ['action | Inspector', 1],
    ['action | Settings → Add gateway', 2],
    ['action | Settings → Studio Switch', 2],
    ['action | + → Model', 2],
    ['in place | Chat composer', 0],
  ]
  for (const [route, count, compact] of examples) {
    const result = reviewPR(desktop(route))
    assert.deepEqual(result.errors, [], route)
    assert.equal(result.counts[0].count, count)
    assert.equal(result.counts[0].compact, compact)
  }
})

test('a pin also needs the same destination on the same platform by its ordinary route', () => {
  for (const [label, path] of [
    ['Jobs', 'work | More → Jobs'],
    ['Device Access', 'settings | Settings → Device Access'],
    ['Composio', 'detail | More → Connect Apps → Composio'],
  ]) {
    const result = reviewPR(desktop('pin | ' + label + '\n- Desktop | ' + path))
    assert.deepEqual(result.errors, [])
    assert.equal(result.counts[0].count, 1)
  }
  for (const route of [
    'pin | Appearance',
    'pin | More → Jobs\n- Desktop | work | More → Jobs',
    'pin | Jobs\n- Desktop | work | More → Tasks',
    'pin | Jobs\n- Desktop | in place | Jobs',
    'pin | Jobs\n- iPhone | work | More → Jobs',
  ])
    assert.ok(checkPR(desktop(route)).length, route)
})

test('distinguish a legitimate nested detail from a page, search or bypass', () => {
  assert.deepEqual(
    checkPR(review.replace('settings | More → Settings → Appearance', 'index | More → Settings')),
    [],
  )
  const icon = review.replace(
    'settings | More → Settings → Appearance',
    'detail | More → Settings → Appearance → App Icon',
  )
  assert.deepEqual(checkPR(icon), [])
  assert.equal(reviewPR(icon).counts[1].count, 4)
  assert.ok(checkPR(icon.replace(' → App Icon', '')).length)
  for (const route of [
    'index | More → Jobs',
    'index | More → Settings',
    'work | Settings → Tasks',
    'work | More → Tools → Jobs',
    'detail | More → Due date',
    'detail | Menu → More → Tasks',
    'detail | More → Settings → Appearance → App look',
    'detail | Search → Appearance',
    'action | Chat → Menu → Inspector',
    'action | More → Tasks',
    'action | Settings → Appearance',
    'settings | Settings → Add gateway',
    'in place | More → Jobs',
    'in place | More -> Jobs',
    'unknown | Jobs',
    'unavailable | N/A',
  ])
    assert.ok(checkPR(desktop(route)).length, route)
})

test('a limitation is allowed but at least one supported platform is required', () => {
  assert.deepEqual(checkPR(desktop('unavailable | iOS system share sheet only')), [])
  assert.ok(checkPR(review.replaceAll(/settings \| .*$/gm, 'unavailable | Unsupported device')).length)
})
