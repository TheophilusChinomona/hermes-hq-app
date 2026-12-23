import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import type { GatewayBackupRequest, GatewayBackupResult } from '../src/shared/gatewayBackup'
import { validProfile } from './connection'
import type { GatewayHttp } from './gatewayHttp'
import {
  backupBytes,
  checkConfig,
  configApplied,
  exportConfig,
  fingerprint,
  planConfig,
  readGatewayFile,
} from './backupRecords'

export type BackupFiles = {
  pick: () => Promise<string | undefined>
  save: (file: string) => Promise<string | undefined>
}
const gone = 'These settings changed or the review expired. Review the file again.'
const refused = 'Hermes did not confirm all settings. Reload the Bot and check the result before retrying.'
async function fileData(path: string) {
  const info = await lstat(path)
  if (!info.isFile() || !path.toLowerCase().endsWith('.json') || info.size > backupBytes)
    throw Error('Select a JSON file up to 2 MB.')
  const fd = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    const actual = await fd.stat()
    if (!actual.isFile() || actual.ino !== info.ino || actual.dev !== info.dev || actual.size !== info.size)
      throw Error('Select the file again.')
    const buffer = Buffer.alloc(actual.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await fd.read(buffer, offset, buffer.length - offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset !== info.size) throw Error('This file changed. Review the latest copy.')
    return readGatewayFile(buffer.subarray(0, offset))
  } finally {
    await fd.close()
  }
}
export function gatewayBackup(
  http: GatewayHttp,
  owner: (id: string) => string | undefined,
  files: BackupFiles,
) {
  type Pending = {
    identity: string
    profile: string
    revision: string
    expires: number
    plan: ReturnType<typeof planConfig>
  }
  const reviews = new Map<string, Pending>()
  let active = false
  const drop = (token: string) => reviews.delete(token)
  return async (q: GatewayBackupRequest): Promise<GatewayBackupResult> => {
    const profile = q.profile
    if (!validProfile(profile) || profile === 'all') throw Error('Choose a Bot.')
    if (q.action === 'discard') {
      if (reviews.get(q.token)?.profile === profile) drop(q.token)
      return {}
    }
    if (active) throw Error('Wait for the current backup to finish.')
    const identity = owner(profile)
    if (!identity) throw Error('Connect to this Bot first.')
    const check = () => {
      if (identity !== owner(profile)) throw Error(gone)
    }
    const send = async (path = '/api/config', body?: unknown) => {
      check()
      const value = await http({
        profile,
        path,
        body,
        method: body ? 'PUT' : 'GET',
        includeDefaultProfile: true,
        timeout: 60000,
      })
      check()
      checkConfig(value)
      return value
    }
    active = true
    try {
      if (q.action === 'export') {
        const config = exportConfig(await send())
        const path = await files.save(
          profile + ' settings ' + new Date().toISOString().slice(0, 10) + '.json',
        )
        if (!path) return {}
        check()
        if (!path.toLowerCase().endsWith('.json')) throw Error('Save this backup as a JSON file.')
        const fd = await open(
          path,
          constants.O_WRONLY | constants.O_CREAT | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0),
          0o600,
        )
        try {
          const info = await fd.stat()
          check()
          if (!info.isFile() || info.nlink !== 1) throw Error('Choose a regular file for this backup.')
          await fd.chmod(0o600)
          await fd.truncate(0)
          await fd.writeFile(config, 'utf8')
        } finally {
          await fd.close()
        }
        return { status: 'Exported settings without saved credentials.' }
      }
      if (q.action === 'apply') {
        const item = reviews.get(q.token)
        if (!item || item.expires < Date.now() || profile !== item.profile || identity !== item.identity)
          throw Error(gone)
        const plan = item.plan
        if (plan.removeTools.length && q.confirmToolRemoval !== true)
          throw Error('Confirm which tools will be removed.')
        if (plan.sensitive.length && q.acceptSensitive !== true)
          throw Error('Review the access and connection settings first.')
        drop(q.token)
        const current = await send()
        if (fingerprint(current) !== item.revision) throw Error(gone)
        const reply = await send('/api/config', { config: plan.config })
        if (reply.ok !== true || reply.error) throw Error(refused)
        let latest
        try {
          latest = await send()
        } catch {
          throw Error(refused)
        }
        if (!configApplied(latest, plan.config)) throw Error(refused)
        return {
          status:
            (plan.mode === 'import' ? 'Imported ' : 'Reset ') +
            plan.changes.length +
            (plan.changes.length === 1 ? ' setting.' : ' settings.'),
        }
      }
      if (q.action !== 'import' && q.action !== 'defaults') throw Error('Unknown backup action.')
      let source
      if (q.action === 'import') {
        const path = await files.pick()
        if (!path) return {}
        check()
        source = await fileData(path)
      }
      const current = await send()
      const defaults = await send('/api/config/defaults')
      const plan = planConfig(current, source ?? defaults, q.action, defaults)
      if (!plan.changes.length)
        return {
          status: plan.skipped
            ? 'Nothing to change. Protected or unavailable settings were kept.'
            : 'Settings already match.',
        }
      const token = randomUUID()
      for (const [id, v] of reviews) if (v.profile === profile || v.expires < Date.now()) drop(id)
      if (reviews.size >= 4) drop(reviews.keys().next().value!)
      reviews.set(token, {
        identity,
        profile,
        revision: fingerprint(current),
        plan,
        expires: Date.now() + 300000,
      })
      setTimeout(() => drop(token), 300000).unref()
      const { mode, changes, skipped, removeTools, sensitive } = plan
      return { review: { token, mode, changes, skipped, removeTools, sensitive } }
    } finally {
      active = false
    }
  }
}
