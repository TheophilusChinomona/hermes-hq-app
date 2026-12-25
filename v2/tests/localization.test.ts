import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forThisComputer, interfaceLanguage, uiText } from '../src/shared/localization'
import { dockCommands, menuState } from '../electron/desktopMenu'
import catalog from '../src/shared/chinese.json'
import { destinations } from '../src/workspace'

test('the preferred supported language and explicit Chinese script take precedence', () => {
  for (const tag of ['zh', 'zh-CN', 'zh_SG', 'zh-Hans-HK'])
    assert.equal(interfaceLanguage([tag]), 'zh-Hans')
  for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-CN'])
    assert.equal(interfaceLanguage([tag]), 'zh-Hant')
  assert.equal(interfaceLanguage(['fr', 'zh-TW', 'en']), 'zh-Hant')
  assert.equal(interfaceLanguage(['en-GB', 'zh-CN']), 'en')
  assert.equal(interfaceLanguage(['?', 'de']), 'en')
  assert.equal(interfaceLanguage([]), 'en')
})

test('each Chinese script covers the workspace and preserves placeholders and English fallback', () => {
  for (const [key, pair] of Object.entries(catalog)) {
    assert.equal(pair.length, 2)
    assert.equal(uiText(key, 'en'), process.platform === 'darwin' ? key : forThisComputer(key))
    for (const value of pair) {
      assert.ok(value.trim(), key)
      assert.deepEqual(value.match(/%@/g), key.match(/%@/g), key)
    }
  }
  for (const lang of ['zh-Hans', 'zh-Hant'] as const) {
    for (const { label } of Object.values(destinations)) assert.notEqual(uiText(label, lang), label)
    assert.equal(uiText('Unknown label', lang), 'Unknown label')
    assert.equal(uiText('constructor', lang), 'constructor')
  }
})

test('read-owner admission errors have both Chinese variants without changing English', () => {
  for (const key of ['Choose a visible conversation.', 'Choose one linked conversation.', 'Read sync is not enabled for this source.']) {
    assert.ok(Object.hasOwn(catalog, key), key)
    for (const lang of ['zh-Hans', 'zh-Hant'] as const) assert.notEqual(uiText(key, lang), key)
    assert.equal(uiText(key, 'en'), key)
  }
})

test('Dock commands keep names that look like labels or replacement patterns', () => {
  const menu = menuState({ ready: true, places: [], canMemo: true, recent: [{ id: 'sample', label: 'Settings $&' }] })
  const labels = dockCommands(menu, () => {}, key => uiText(key, 'zh-Hant')).map(item => item.label)
  assert.ok(labels.includes('開啟 Settings $&'))
  assert.ok(labels.includes('為 Settings $& 錄製語音備忘錄'))
})
