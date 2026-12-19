import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workbench } from './support/claw-tools'

test('the sign-in order form starts from the saved order', async () => {
  const profiles = ['desk', 'home', 'work'].map((profileId) => ({ profileId }))
  const a = workbench({
    'models.authStatus': () => ({
      providers: [{ provider: 'studio', profileOrder: ['work', 'home', 'removed'], profiles }],
      providerCapabilities: [],
    }),
    'models.authOrderSet': () => ({}),
  })
  const order = a.actions(await a.open('providers')).find((action) => action.label === 'Sign-in order')!
  // The order skips desk, so saving this form again must not turn it back on.
  assert.equal(order.fields[0].initial, 'work\nhome')
})
