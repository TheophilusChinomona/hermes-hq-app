import assert from 'node:assert/strict'
import test from 'node:test'
import { safeTerminalCommand } from '../src/shared/modelFallback'
import { accountOffer, accountWays, poolKey } from '../src/shared/providerAccounts'
import { priceDate } from '../src/shared/priceAge'
import { rolledBackPrompt, tileActionPrompt } from '../src/shared/tileMaking'
import { tileFiles } from '../src/shared/tileFiles'
import { threadPreview } from '../src/shared/threadPreview'
import type { Attachment, Message } from '../src/shared/types'
import type { ProviderLimits } from '../src/shared/usageLimits'

const plan = (slug: string, left: number, more: Partial<ProviderLimits> = {}): ProviderLimits => ({
  slug,
  name: slug,
  windows: [{ label: 'Week', left }],
  notes: [],
  shares: [],
  precision: 0,
  warn: 75,
  danger: 90,
  ...more,
})

test('a plan offers its accounts only where a provider can hold another one', () => {
  assert.equal(accountOffer([plan('anthropic', 60)], 0), undefined)
  assert.equal(accountOffer([plan('anthropic', 10)], 0), 'backup')
  assert.equal(accountOffer([plan('anthropic', 60, { status: 'Rate limited' })], 0), 'backup')
  assert.equal(
    accountOffer([plan('anthropic', 60, { notes: [{ label: 'North rate limited' }] })], 0),
    'backup',
  )
  const two = [plan('anthropic', 60), plan('anthropic', 5), plan('copilot', 1)]
  assert.deepEqual(
    two.map((_, i) => accountOffer(two, i)),
    [undefined, 'manage', undefined],
  )
  assert.equal(poolKey('claude-subscription-max'), 'anthropic')
  assert.deepEqual(accountWays('openai-codex'), { signIn: true, key: false })
  assert.deepEqual(accountWays('gemini'), { signIn: false, key: true })
  assert.equal(
    safeTerminalCommand('hermes auth add openai-codex --type oauth'),
    'hermes auth add openai-codex --type oauth',
  )
})

test('a thread row shows its opening photos, files and memo, never those of a protected turn', () => {
  const file = (name: string, mime: string, more: Partial<Attachment> = {}): Attachment => ({
    id: name,
    name,
    mime,
    bytes: 1,
    ...more,
  })
  const first: Message = {
    id: 'a',
    role: 'user',
    text: 'Look',
    time: 1,
    files: [...'abcd']
      .map((n) => file(n + '.png', 'image/png'))
      .concat(
        file('plan.pdf', 'application/pdf'),
        file('memo.m4a', 'audio/mp4', { memo: { transcript: 'Hi' } as never }),
      ),
  }
  const shown = threadPreview(first)!
  assert.equal(shown.photos.length, 3)
  assert.equal(shown.more, 1)
  assert.deepEqual(
    shown.files.map((f) => f.name),
    ['plan.pdf'],
  )
  assert.equal(shown.words, '4 photos, Voice memo, File, plan.pdf')
  assert.equal(threadPreview({ ...first, protectedTurn: true }), undefined)
  assert.equal(threadPreview({ ...first, files: [] }), undefined)
  assert.equal(threadPreview(undefined), undefined)
})

test('an old price names its day and a new one says nothing', () => {
  const now = Date.UTC(2027, 2, 10, 12)
  assert.equal(priceDate(now - 86_400_000, now, 'en-US', 'UTC'), undefined)
  assert.equal(priceDate(now - 86_400_001, now, 'en-US', 'UTC'), 'Mar 9, 2027')
  assert.equal(priceDate(0, now), undefined)
})

test('a tile’s button and a roll back send the iPhone app’s words', () => {
  assert.match(
    tileActionPrompt('/Users/me/sales.html', 'Sales', 'Show April'),
    /^Show April\n\n\(Asked from my Hermes HQ tile “Sales”, \/Users\/me\/sales\.html\. Do it, then give that tile its new data in place/,
  )
  assert.match(
    rolledBackPrompt('/Users/me/sales.html', 'Sales', 3),
    /^I rolled my Hermes HQ tile “Sales” \(\/Users\/me\/sales\.html\) back to its version 3\. .*don't change its look, layout, <title> or <meta> tags\.\n\nIf a scheduled job/,
  )
})

test('only dashboard pages of a reply go to Tiles together', () => {
  const file = (path: string, more: Partial<Attachment> = {}): Attachment => ({
    id: path,
    name: path,
    path,
    mime: 'text/html',
    bytes: 1,
    ...more,
  })
  const reply: Message = {
    id: 'a',
    role: 'assistant',
    text: '',
    time: 1,
    files: [
      file('/a.html'),
      file('/b.tile.json'),
      file('/a.html'),
      file('/c.pdf'),
      file('/d.html', { missing: true }),
      file('relative.html'),
    ],
  }
  assert.deepEqual(tileFiles(reply), ['/a.html', '/b.tile.json'])
})
