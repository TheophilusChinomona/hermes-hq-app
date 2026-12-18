/** Two independently connected desktops, one disposable Hermes gateway. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { gatewayBackup } from '../electron/gatewayBackup'
import { gatewayHttp } from '../electron/gatewayHttp'

export async function checkHermesBackup(first: Hermes, dir: string) {
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  const home = join(dir, '.hermes')
  const profile = 'default'
  assert.equal(first.profiles.rows.get(profile)?.path, home)
  const file = join(dir, 'original.json')
  const invalid = join(dir, 'invalid.json')
  const client = join(dir, 'second-client')
  await mkdir(client)
  const second = new Hermes(new Files(client), () => {})
  let picked = file
  const backup = (service: Hermes) =>
    gatewayBackup(gatewayHttp(service), (id) => service.profiles.rows.get(id)?.path, {
      pick: async () => picked,
      save: async () => file,
    })
  const path = '/api/config'
  const http = gatewayHttp(first)
  const edit = async (agent: object) => {
    const result = await http({
      profile,
      path,
      includeDefaultProfile: true,
      method: 'PUT',
      body: { config: { agent } },
    })
    assert.equal(result.ok, true)
  }
  const current = async (app: Hermes) =>
    (await gatewayHttp(app)({ profile, path, includeDefaultProfile: true })).agent as Record<string, unknown>
  try {
    await second.roster({})
    assert.equal(second.profiles.rows.get(profile)?.path, home)
    assert.notEqual(first.client(profile), second.client(profile))
    const source = backup(first)
    const target = backup(second)
    assert.match((await source({ profile, action: 'export' })).status!, /Exported/)
    const original = await readFile(file, 'utf8')
    assert.equal(JSON.parse(original).agent.max_turns, 2)
    assert.equal((await target({ profile, action: 'import' })).review, undefined)
    await edit({ max_turns: 7 })
    assert.equal((await current(second)).max_turns, 7)
    const snapshot = () => readFile(join(home, 'config.yaml'), 'utf8')
    const before = await snapshot()
    picked = invalid
    for (const content of [
      '{',
      '{"format":"hq-bot.preferences","preferences":{"theme":"light"}}',
      '{"agent":{"constructor":{}}}',
    ]) {
      await writeFile(invalid, content)
      await assert.rejects(target({ profile, action: 'import' }))
      assert.equal(await snapshot(), before)
    }
    picked = file
    const preview = async () => {
      const { review } = await target({ profile, action: 'import' })
      assert.ok(review)
      assert.deepEqual(
        review.changes.map((change) => change.field),
        ['agent.max_turns'],
      )
      return {
        profile,
        token: review.token,
        action: 'apply' as const,
        confirmToolRemoval: false,
        acceptSensitive: false,
      }
    }
    const stale = await preview()
    await edit({ max_turns: 9 })
    await assert.rejects(target(stale), /settings changed/)
    assert.equal((await current(second)).max_turns, 9)
    const apply = await preview()
    assert.match((await target(apply)).status!, /Imported 1 setting\./)
    await assert.rejects(target(apply), /review expired/)
    assert.equal((await current(first)).max_turns, 2)
    await second.roster({ restart: true })
    assert.equal((await current(second)).max_turns, 2)
    assert.equal(await readFile(file, 'utf8'), original)
    console.log(
      'Verified two-client backup, corrupt and mismatched rejection, concurrent change, one-time restore and reconnect.',
    )
  } finally {
    second.close()
  }
}
