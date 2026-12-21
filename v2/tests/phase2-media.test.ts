import { memoRecovery, memoScope } from '../src/memoRecovery'
import test from 'node:test'
import assert from 'node:assert/strict'
import { desktopStatus } from '../electron/cloudTools'
import { assistantDefaults } from '../electron/samplehost'
import { isPhoneProposal, phoneProposal } from '../src/shared/phone'

test('desktop status respects availability and accepts only hosted addresses', () => {
  for (const state of ['down', 'starting', 'not_available'])
    assert.ok(desktopStatus({ webapp_state: state }).problem)
  assert.equal(
    desktopStatus({ webapp_state: 'ready', webapp_url: 'https://a.agents.nousresearch.com/app' }).address,
    'https://a.agents.nousresearch.com/app',
  )
  assert.equal(desktopStatus({ webapp_url: 'https://a.nousresearch.com.example.org/' }).address, undefined)
  assert.equal(desktopStatus({}).problem, undefined)
})
test('local proposal links render before setup loads and normalize only with a matching outbound country', () => {
  const link = 'hermes://phone-call?to=2125550100&goal=Meeting'
  assert.ok(isPhoneProposal(link))
  assert.equal(phoneProposal(link), undefined)
  assert.equal(isPhoneProposal(link.replace('2125550100', '0125550100')), false)
  assert.equal(phoneProposal(link, '+442079460000'), undefined)
  assert.equal(phoneProposal(link, '+12125550142')?.to, '+12125550100')
})
test('explicit assistant tuning preserves unrelated telephony and recording settings', () => {
  const defaults = assistantDefaults(false, {
    default_texml_app_id: 'app',
    recording_settings: { channels: 'dual', enabled: true },
  })
  assert.equal(Reflect.get(defaults.telephony_settings, 'default_texml_app_id'), 'app')
  assert.deepEqual(defaults.telephony_settings.recording_settings, { channels: 'dual', enabled: false })
  assert.equal(defaults.interruption_settings.enable, true)
})

test('recordings are bounded, scoped by account and session, and tolerate late decode failure', async () => {
  const scope = memoScope('A', 'chat', 'bot', 'one')
  const clip = Promise.resolve({ seconds: 2, wave: [42], data: new ArrayBuffer(4) })
  const saved = { clip, transcript: 'My draft' }
  memoRecovery.remember(scope, { clip: Promise.resolve(undefined) })
  memoRecovery.remember(scope, saved)
  await clip
  assert.equal(memoRecovery.get(scope), saved)
  assert.equal(memoRecovery.get(memoScope('A', 'chat', 'bot', 'two')), undefined)
  assert.equal(memoRecovery.get(memoScope('B', 'chat', 'bot', 'one')), undefined)
  for (let i = 0; i < 4; i++) memoRecovery.remember(String(i), { clip })
  assert.equal(memoRecovery.get(scope), undefined)
  for (let i = 0; i < 4; i++) memoRecovery.forget(String(i))
})
