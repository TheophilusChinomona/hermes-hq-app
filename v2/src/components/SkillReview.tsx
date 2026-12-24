import { useState } from 'react'
import { uiText } from '../shared/localization'
import { errorText } from '../shared/identity'
import type { SkillFinding, SkillPreview, SkillScan, WithdrawnSkill } from '../../electron/skillReview'
import { useHQ } from '../store'
import { Row, Section, useResource } from './ui'
import './skillReview.css'

const fill = (text: string, value: string) => uiText(text).replace('%@', () => value)
const trusts: Record<string, string> = { builtin: 'Official', trusted: 'Trusted', community: 'Community' }
const severities: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' }

type Reviewed = { selected: string; name: string; identifier: string; description?: string | null; excerpt?: string | null; preview?: SkillPreview; refused?: string }
/** What a skill holds and what the security scan found, read before anything is installed. */
export function useSkillReview(profile: string, selected: string) {
  const review = useResource(async (): Promise<Reviewed | undefined> => {
    if (!selected) return
    const look = (identifier: string) => window.hq.call('skillReview', { profile, action: 'preview', identifier })
    const found = (result: Awaited<ReturnType<typeof look>>): Reviewed | undefined =>
      result.refused
        ? { selected, name: selected, identifier: selected, refused: result.refused }
        : result.preview && { selected, ...result.preview, preview: result.preview }
    const direct = found(await look(selected).catch(() => ({})))
    if (direct) return direct
    // Search results carry a bare name, and older gateways can only describe a skill.
    const { info } = await window.hq.rpc(profile, 'skills.manage', { action: 'inspect', query: selected })
    if (!info?.name || !info.identifier)
      throw Error('The gateway could not identify a unique skill. Choose a catalog entry.')
    const named = info.identifier === selected ? undefined : found(await look(info.identifier).catch(() => ({})))
    return named ?? { selected, name: info.name, identifier: info.identifier, description: info.description, excerpt: info.skill_md_preview }
  }, [profile, selected])
  const skill = review.value?.selected === selected ? review.value : undefined
  const target = skill?.preview?.identifier
  const scan = useResource(
    async () => (target ? { target, ...(await window.hq.call('skillReview', { profile, action: 'scan', identifier: target })) } : undefined),
    [profile, target],
  )
  const result = scan.value?.target === target ? scan.value : undefined
  return {
    loading: review.loading,
    error: review.error,
    reload: review.reload,
    skill,
    scanning: !!target && scan.loading,
    scan: result?.scan,
    scanFailed: !!target && !scan.loading && !result?.scan && !result?.refused,
    refused: skill?.refused ?? result?.refused,
  }
}

export function SkillContents({ preview }: { preview: SkillPreview }) {
  const [files, show] = useState(false)
  return (
    <>
      <Row detail={[uiText(trusts[preview.trust] ?? preview.trust), preview.source, preview.repo].filter(Boolean).join(' · ')}>
        {uiText('Source')}
      </Row>
      {!!preview.tags.length && <Row detail={preview.tags.join(', ')}>{uiText('Tags')}</Row>}
      {preview.instructions && (
        <div className="skill-instructions" role="region" tabIndex={0} aria-label={uiText('Instructions')}>
          <strong>{uiText('Instructions')}</strong>
          <pre>{preview.instructions}</pre>
        </div>
      )}
      {!!preview.files.length && (
        <>
          <button className="row" aria-expanded={files} onClick={() => show(!files)}>
            <span className="row-body">
              <span>{uiText('Files')} ({preview.files.length})</span>
              <small>{uiText(files ? 'Hide file list' : 'Show file list')}</small>
            </span>
          </button>
          {files && <pre className="skill-files">{preview.files.join('\n')}</pre>}
        </>
      )}
    </>
  )
}

export function SkillScanResult({ scan, scanning, failed }: { scan?: SkillScan; scanning: boolean; failed: boolean }) {
  if (scanning) return <p role="status">{uiText('Checking this skill for security problems…')}</p>
  if (failed) return <p>{uiText('The security check is unavailable right now. Hermes checks the skill again when you install it.')}</p>
  if (!scan) return null
  const groups = new Map<string, SkillFinding[]>()
  for (const finding of scan.findings) groups.set(finding.severity, [...(groups.get(finding.severity) ?? []), finding])
  return (
    <div className="skill-scan">
      <strong>{uiText('What the scan found')}</strong>
      {!groups.size && <p>{uiText('No problems found.')}</p>}
      {[...groups].map(([severity, findings]) => (
        <section key={severity} aria-label={uiText(severities[severity] ?? severity)}>
          <h4>{uiText(severities[severity] ?? severity)} ({findings.length})</h4>
          <ul>
            {findings.map((finding, i) => (
              <li key={i}>
                {finding.description || finding.category}
                <small>{[finding.category, finding.place].filter(Boolean).join(' · ')}</small>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {scan.policy === 'block' && <p role="alert">{uiText('Hermes will not install this skill.')} {scan.reason}</p>}
    </div>
  )
}

/** Skills Hermes has withdrawn. Older gateways report none, so nothing changes for them. */
export function useWithdrawnSkills(profile: string) {
  const data = useResource(
    async () => ({ profile, skills: (await window.hq.call('skillReview', { profile, action: 'withdrawn' })).withdrawn ?? [] }),
    [profile],
    true,
  )
  return { find: (name: string) => data.value?.profile === profile ? data.value.skills.find((skill) => skill.name === name) : undefined, reload: data.reload }
}

export function WithdrawnSkillSection({ profile, skill, removed }: { profile: string; skill: WithdrawnSkill; removed: () => void }) {
  const locked = useHQ((s) => s.host?.readOnly)
  const [asking, ask] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function uninstall() {
    wait(true)
    fail('')
    try {
      await window.hq.call('skillReview', { profile, action: 'remove', name: skill.name })
      removed()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
      ask(false)
    }
  }
  return (
    <Section title={uiText('Revoked')}>
      <p className="skill-revoked" role="note">{skill.reason}</p>
      {skill.hub && !locked && (asking ? (
        <div className="agent-actions left" aria-busy={busy}>
          <strong>{fill('Uninstall %@?', skill.name)}</strong>
          <button className="secondary" autoFocus disabled={busy} onClick={() => ask(false)}>{uiText('Cancel')}</button>
          <button className="secondary danger" disabled={busy} onClick={() => void uninstall()}>
            {uiText(busy ? 'Uninstalling…' : 'Uninstall')}
          </button>
        </div>
      ) : (
        <Row className="danger" action={() => ask(true)}>{uiText('Uninstall')}</Row>
      ))}
      {error && <p role="alert" className="error">{error}</p>}
    </Section>
  )
}
