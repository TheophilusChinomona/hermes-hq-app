/** Two desktop sessions against the disposable Hermes gateway in scripts/isolated.ts. */
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DeviceAttachmentLimit } from '../electron/attachmentLimit'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { PreferenceSync } from '../electron/sync'
import { commandKey } from '../src/shared/commandFavorites'
import { modelKeys } from '../src/shared/modelPreferences'
import { migrateControls } from '../src/shared/syncedControls'
import { adopt, outgoing } from '../src/sync'
import { mappedPreferences, newClient } from '../tests/support/mapped-preferences'
import type { Preferences } from '../src/store'
import type { CanonicalProfilesResult } from '../vendor/hermes/gateway-contract.generated'

export async function checkHermesSync(first: Hermes, dir: string) {
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  const home = join(dir, '.hermes')
  assert.equal(first.profiles.rows.get('default')?.path, home)
  const a = join(dir, 'first-client')
  const b = join(dir, 'second-client')
  await mkdir(a)
  await mkdir(b)
  new DeviceAttachmentLimit(a).set(17)
  new DeviceAttachmentLimit(b).set(5)
  const second = new Hermes(new Files(b), () => {})
  // Use an in-fixture codec for the synthetic snapshots. The test never uses
  // the user's Keychain, user accounts, installed app or actual preferences.
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  }
  const sync = async (service: Hermes, root: string, p: Preferences) => {
    const fresh = new PreferenceSync(
      root,
      cipher,
      () => service.profiles.rows.get('default')?.path,
      () => service.client('default'),
    )
    const data = structuredClone(outgoing(p))
    const reply = await fresh.perform({ data })
    Object.assign(p, adopt(p, reply.data, data))
  }
  const snapshot = async () => {
    const result = await first
      .client('default')
      .request<CanonicalProfilesResult>('profiles.list', { include_sessions: false })
    const row = result.profiles.find((p) => p.name === 'default')!
    return { meta: row.ui_meta, revisions: row.ui_meta_revisions }
  }
  try {
    await second.roster({})
    assert.equal(second.profiles.rows.get('default')?.path, home)
    assert.notEqual(first.client('default'), second.client('default'))
    const left = mappedPreferences(true)
    migrateControls(left)
    const right = newClient()
    const sendLeft = () => sync(first, a, left)
    const sendRight = () => sync(second, b, right)
    await sendLeft()
    await sendRight()
    assert.deepEqual(outgoing(left), outgoing(right))
    const before = await snapshot()
    assert.ok(before.meta?.['hermes-hq-sync.settings'])
    assert.ok(before.meta?.['hermes-hq-sync.library'])
    assert.doesNotMatch(
      JSON.stringify(before.meta),
      /attachmentLimit|my note|this Mac|approvalActions|gatewaySpeech/,
    )
    left.appearance[commandKey] = ['/model', '/status', '/help']
    right.appearance[modelKeys.stars] = ['example::Local', 'example::Small']
    left.snippets[0].text = 'A single sentence.'
    right.wordFixes = []
    await Promise.all([sendLeft(), sendRight()])
    await sendLeft()
    await sendRight()
    assert.deepEqual(outgoing(left), outgoing(right))
    assert.deepEqual(right.appearance[commandKey], ['/model', '/status', '/help'])
    assert.deepEqual(left.appearance[modelKeys.stars], ['example::Local', 'example::Small'])
    assert.equal(right.snippets[0].text, 'A single sentence.')
    assert.deepEqual(left.wordFixes, [])
    assert.equal(new DeviceAttachmentLimit(a).read(), 17)
    assert.equal(new DeviceAttachmentLimit(b).read(), 5)
    assert.equal(right.approvalActions, false)
    const after = await snapshot()
    assert.notDeepEqual(before.revisions, after.revisions)
    await sendRight()
    await sendLeft()
    assert.deepEqual((await snapshot()).revisions, after.revisions, 'Unchanged profiles must not write again')
    left.synced = []
    left.theme = 'light'
    await sendLeft()
    assert.deepEqual((await snapshot()).revisions, after.revisions, 'Opted-out clients must not write')
    console.log(
      'Two separate Hermes clients synchronized all 60 transferable Mac inventory entries, rebased competing changes and preserved local limits, approvals and opt-out.',
    )
  } finally {
    second.close()
  }
}
