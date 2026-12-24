import { setTimeout as pause } from 'node:timers/promises'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'
import { validProfile } from './connection'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

export type SkillPreview = {
  name: string
  description: string
  identifier: string
  source: string
  repo: string
  trust: string
  tags: string[]
  instructions: string
  files: string[]
}
export type SkillFinding = { severity: string; category: string; place: string; description: string }
export type SkillScan = { policy: 'allow' | 'ask' | 'block'; reason: string; summary: string; findings: SkillFinding[] }
export type WithdrawnSkill = { name: string; reason: string; hub: boolean }
export type SkillReviewRequest = { profile: string } & (
  | { action: 'preview' | 'scan'; identifier: string }
  | { action: 'withdrawn' }
  | { action: 'remove'; name: string }
)
export type SkillReviewResult = {
  preview?: SkillPreview
  scan?: SkillScan
  /** Hermes will not install this skill, in its own words. */
  refused?: string
  withdrawn?: WithdrawnSkill[]
}

// Skill files and scan results come from strangers. Keep them as plain text and
// drop characters that could reorder or hide part of a line.
const unseen = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g
const lines = (value: unknown, limit = 4000) => string(value).replace(/\r\n?/g, '\n').replace(unseen, '').trim().slice(0, limit)
const words = (value: unknown, limit = 300) => lines(value, limit * 4).replace(/\s+/g, ' ').slice(0, limit)
const list = (value: unknown, limit: number) => (Array.isArray(value) ? value.slice(0, limit) : [])
const severities = ['critical', 'high', 'medium', 'low']

export function skillPreview(value: Record<string, unknown>): SkillPreview {
  const name = words(value.name),
    identifier = string(value.identifier).trim()
  if (!name || !identifier || identifier.length > 1024 || /[\x00-\x1f]/.test(identifier))
    throw Error('The gateway could not identify a unique skill. Choose a catalog entry.')
  return {
    name,
    identifier,
    description: lines(value.description),
    source: words(value.source),
    repo: words(value.repo),
    trust: words(value.trust_level, 40),
    tags: list(value.tags, 40).map((tag) => words(tag, 80)).filter(Boolean),
    instructions: lines(value.skill_md, 200000),
    files: list(value.files, 1000).map((file) => words(file)).filter(Boolean),
  }
}
export function skillScan(value: Record<string, unknown>): SkillScan {
  const policy = value.policy
  if (policy !== 'allow' && policy !== 'ask' && policy !== 'block') throw Error('The scan result was not readable.')
  const rank = (severity: string) => (severities.indexOf(severity) + severities.length + 1) % (severities.length + 1)
  return {
    policy,
    reason: words(value.policy_reason, 500),
    summary: words(value.summary, 500),
    findings: list(value.findings, 300)
      .map(record)
      .map((row) => ({
        severity: words(row.severity, 20).toLowerCase() || 'low',
        category: words(row.category, 60).replace(/[_-]+/g, ' '),
        // Line 0 means the finding is about the whole file.
        place: words(row.file) + (Number.isSafeInteger(row.line) && Number(row.line) > 0 ? ':' + row.line : ''),
        description: words(row.description),
      }))
      .sort((a, b) => rank(a.severity) - rank(b.severity)),
  }
}
export function withdrawnSkills(value: Record<string, unknown>): WithdrawnSkill[] {
  return list(value.items ?? value.skills, 2000)
    .map(record)
    .filter((row) => typeof row.revoked === 'string' && !!string(row.name))
    .map((row) => ({
      name: string(row.name),
      reason: maskSecrets(lines(row.revoked)) || 'Hermes no longer allows this skill.',
      hub: row.provenance === 'hub',
    }))
}
/** Hermes sends the installer's last lines with a refusal. The last one alone rarely says why. */
export function skillInstallError(error: unknown) {
  const log = error instanceof JsonRpcGatewayError ? lines(record(error.data).log) : ''
  if (!log) return error
  const kept: string[] = []
  let size = 0
  for (const line of maskSecrets(log).split('\n').map((l) => l.trim()).filter(Boolean).reverse()) {
    size += line.length + 1
    if (size > 460 && kept.length) break
    kept.unshift(line.slice(0, 460))
  }
  return Error(kept.join('\n'))
}

/** Looks inside a hub skill before it is installed, and reports skills Hermes has withdrawn. */
export function skillReview(http: GatewayHttp, wait: (ms: number) => Promise<unknown> = pause) {
  const removing = new Set<string>()
  const withdrawn = async (profile: string) =>
    withdrawnSkills(await http({ profile, path: '/api/skills', includeDefaultProfile: true }))
  return async (q: SkillReviewRequest): Promise<SkillReviewResult> => {
    const { profile } = q
    if (!validProfile(profile)) throw Error('Choose an available Bot.')
    if (q.action === 'withdrawn') return { withdrawn: await withdrawn(profile) }
    if (q.action === 'preview' || q.action === 'scan') {
      const { identifier } = q
      if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 1024 || /[\x00-\x1f]/.test(identifier))
        throw Error('Choose a skill from Marketplace.')
      try {
        const data = await http({
          profile,
          path: '/api/skills/hub/' + q.action,
          query: { identifier },
          timeout: 45000,
          includeDefaultProfile: true,
          explain: true,
        })
        return q.action === 'preview' ? { preview: skillPreview(data) } : { scan: skillScan(data) }
      } catch (error) {
        if (error instanceof GatewayHttpError && error.status === 409 && error.reason?.message)
          return { refused: error.reason.message }
        // An older gateway has no such page, and says so the same way it says
        // that the name is unknown. The caller then asks the older way.
        if (error instanceof GatewayHttpError && [404, 405, 426].includes(error.status)) return {}
        throw error
      }
    }
    if (q.action !== 'remove') throw Error('Choose a skill action.')
    if (removing.has(profile)) throw Error('Wait for the other skill change to finish.')
    removing.add(profile)
    try {
      if (!(await withdrawn(profile)).some((skill) => skill.hub && skill.name === q.name))
        throw Error('Refresh the skill list. This skill cannot be uninstalled here.')
      const failed = 'The uninstall didn’t finish.'
      const started = string(
        (await http({ profile, path: '/api/skills/hub/uninstall', method: 'POST', body: { name: q.name }, includeDefaultProfile: true })).name,
      )
      if (!/^\w[\w.:-]{0,199}$/.test(started)) throw Error(failed)
      for (const end = Date.now() + 5 * 60_000; ; ) {
        const status = await http({
          profile,
          path: '/api/actions/' + encodeURIComponent(started) + '/status',
          query: { lines: '50' },
          includeDefaultProfile: true,
        })
        if (status.running !== true) {
          if (status.exit_code === 0) return {}
          const tail = list(status.lines, 200).map((line) => words(line)).filter(Boolean).slice(-2)
          throw Error(tail.length ? maskSecrets(tail.join('\n')) : failed)
        }
        if (Date.now() > end) throw Error('Hermes is still working on this. Check your skills again in a few minutes.')
        await wait(1200)
      }
    } finally {
      removing.delete(profile)
    }
  }
}
