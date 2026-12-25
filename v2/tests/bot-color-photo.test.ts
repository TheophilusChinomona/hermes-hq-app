import test from 'node:test'
import assert from 'node:assert/strict'
import { Profiles } from '../electron/profiles'
import { HEAD_KEY, defaultHead, storedHead } from '../src/hq/heads/head'
import type { CanonicalProfileRow } from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

for (const kind of ['saved', 'default', 'basic', 'unmarked'] as const) {
  test(`color-only save preserves ${kind} photo metadata and never writes an asset`, async () => {
    const row: CanonicalProfileRow = { name: 'jasper', path: '/fictional/jasper', has_avatar: true,
      ui_meta: { 'hermes-bots': { imageKind: kind === 'unmarked' ? undefined : 'photo', color: '#334455' },
        ...(kind === 'saved' ? { [HEAD_KEY]: storedHead(defaultHead('jasper')) } : {}),
        ...(kind === 'basic' ? { 'hq-bot': { shape: 'square' } } : {}) },
      ui_meta_revisions: { [HEAD_KEY]: kind === 'saved' ? 3 : 0, 'hermes-bots': 2 } }
    const writes: string[] = []
    const client = { request: async (method: string, params: any) => {
      if (method === 'profiles.list') return { profiles: [structuredClone(row)] }
      if (method === 'profiles.get_asset') return { found: true, data: 'data:image/png;base64,cGhvdG8=' }
      writes.push(method)
      assert.equal(method, 'profiles.configure', 'Do not replace, clear or mirror the photo')
      Object.assign(row.ui_meta!, params.ui_meta)
      assert(!JSON.stringify(params).includes('preservePhoto'), 'The intent is IPC-only, not stored or sent to Hermes')
      return { ok: true, applied: { ui_meta: true } }
    } } as unknown as GatewayClient
    const api = new Profiles(() => client)
    await api.list()
    const changes = { preservePhoto: true, color: '#228877', headRevision: kind === 'saved' ? 3 : 0,
      ...(kind === 'basic' ? {} : { head: { ...defaultHead('jasper'), color: 'teal' as const } }) }
    const updated = await api.edit({ profile: 'jasper', changes })
    assert.equal(updated.hasAvatar, true)
    assert.equal(updated.photo, true)
    assert.equal((row.ui_meta!['hermes-bots'] as Record<string, unknown>).imageKind, 'photo', 'Older clients still recognize the photo')
    assert.deepEqual(writes, ['profiles.configure'])
    if (kind !== 'basic') assert.equal((row.ui_meta![HEAD_KEY] as Record<string, unknown>).color, 'teal')
  })
}

for (const asset of ['mirror', 'unavailable'] as const) {
  test(`color-only save leaves a ${asset} asset untouched without marking a thumbnail as a photo`, async () => {
    const row: CanonicalProfileRow = { name: 'jasper', path: '/fictional/jasper', has_avatar: true,
      ui_meta: { 'hermes-bots': { imageKind: 'shape' }, [HEAD_KEY]: storedHead(defaultHead('jasper')) },
      ui_meta_revisions: { [HEAD_KEY]: 2 } }
    const header = Buffer.alloc(24)
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(header)
    header.writeUInt32BE(288, 16); header.writeUInt32BE(288, 20)
    const calls: string[] = []
    const client = { request: async (method: string, params: any) => {
      calls.push(method)
      if (method === 'profiles.list') return { profiles: [structuredClone(row)] }
      if (method === 'profiles.get_asset') {
        if (asset === 'unavailable') throw Error('Offline asset')
        return { found: true, data: 'data:image/png;base64,' + header.toString('base64') }
      }
      assert.equal(method, 'profiles.configure')
      Object.assign(row.ui_meta!, params.ui_meta)
      return { ok: true, applied: { ui_meta: true } }
    } } as unknown as GatewayClient
    const api = new Profiles(() => client)
    await api.list()
    const updated = await api.edit({ profile: 'jasper', changes: {
      head: { ...defaultHead('jasper'), color: 'teal' }, color: '#228877', headRevision: 2, preservePhoto: true,
    } })
    assert.equal(updated.hasAvatar, true)
    assert.equal(updated.photo, false)
    assert(!calls.includes('profiles.set_asset'))
    assert.equal((row.ui_meta!['hermes-bots'] as Record<string, unknown>).imageKind, 'shape')
  })
}
