import test from 'node:test'
import assert from 'node:assert/strict'
import { applyToBots, canShare, type SharedEdit } from '../src/shared/applyModels'
import type { ModelSetupRequest, ModelSetupResult } from '../src/shared/modelSetup'

const helper: SharedEdit = { area: 'helpers', task: 'title', choice: { provider: 'nous', model: 'sample' }, endpoint: '', effort: '' }
const loaded = (area: string, profile: string, data: object = {}) => ({ area, revision: 'rev-' + profile, data }) as unknown as ModelSetupResult

test('each Bot is saved against its own settings, and one failure does not stop the rest', async () => {
  const saves: ModelSetupRequest[] = []
  const result = await applyToBots(['ivy', 'wren', 'juno'], helper, async (q) => {
    if (q.action === 'load') return loaded(q.area, q.profile)
    saves.push(q)
    if (q.profile === 'wren') throw Error('The Bot or its model settings changed.')
    return loaded('helpers', q.profile)
  }, false)
  assert.deepEqual(saves.map((q) => q.action === 'save' && [q.profile, q.expected]), [['ivy', 'rev-ivy'], ['wren', 'rev-wren'], ['juno', 'rev-juno']])
  assert.deepEqual(result, [{ id: 'ivy' }, { id: 'wren', error: 'The Bot or its model settings changed.' }, { id: 'juno' }])
})

test('a cost warning is passed on unless it was already accepted', async () => {
  const run = (accepted: boolean) => {
    const saves: (string | undefined)[] = []
    return applyToBots(['ivy'], { ...helper, confirmation: 'mine' }, async (q) => {
      if (q.action === 'load') return loaded(q.area, q.profile)
      const token = q.edit.area === 'helpers' ? q.edit.confirmation : undefined
      saves.push(token)
      return token ? loaded('helpers', 'ivy') : { ...loaded('helpers', 'ivy'), confirmation: 'theirs', warning: 'This model may cost more.' }
    }, accepted).then((result) => ({ result, saves }))
  }
  assert.deepEqual(await run(false), { result: [{ id: 'ivy', error: 'This model may cost more.' }], saves: [undefined] })
  assert.deepEqual(await run(true), { result: [{ id: 'ivy' }], saves: [undefined, 'theirs'] })
})

test('a fallback chain does not carry the first Bot’s row numbers, and clears an older single fallback', async () => {
  const edit: SharedEdit = { area: 'fallbacks', entries: [{ provider: 'nous', model: 'sample', endpoint: '', source: 2 }] }
  const sent: unknown[] = []
  await applyToBots(['ivy', 'wren'], edit, async (q) => {
    if (q.action === 'load') return loaded(q.area, q.profile, { entries: q.profile === 'wren' ? [{ provider: 'nous', model: 'sample', endpoint: '', source: 0 }] : [], ...(q.profile === 'ivy' ? { legacy: { provider: 'x', model: 'y', endpoint: '' } } : {}) })
    sent.push(q.edit)
    return loaded('fallbacks', q.profile)
  }, false)
  assert.deepEqual(sent, [
    { area: 'fallbacks', entries: [{ provider: 'nous', model: 'sample', endpoint: '' }], reconcile: true },
    { area: 'fallbacks', entries: [{ provider: 'nous', model: 'sample', endpoint: '', source: 0 }] },
  ])
  assert.equal(canShare({ area: 'mixture', mixture: { presets: [], default: '', active: '' } }), false)
})
