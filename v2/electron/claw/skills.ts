import { record, string } from '../../src/shared/identity'
import type { ClawRow } from '../../src/shared/clawTools'
import {
  at,
  label,
  longField,
  parts,
  pick,
  pretty,
  rows,
  safe,
  secretField,
  sentence,
  some,
  strings,
  text,
  textField,
  toggle,
  type Data,
} from './fields'
import { body, row, screen, type Page } from './page'
import { importSkill } from './library'
import { parseDotEnv } from './secrets'
import { chats } from './sessions'
import { openLink } from './wizard'

const agent = (p: Page) => ({ agentId: p.profile })
const skillKey = (d: Data) => label(d, 'skillKey', 'name')
function hubUpdate(p: Page, slug?: string) {
  return p.operation(
    slug ? 'Update from ClawHub' : 'Update all ClawHub skills',
    'skills.update',
    [toggle('force', 'Overwrite local changes')],
    (slug ? 'Update ' + slug : 'Update all installed ClawHub skills') +
      ' for ' +
      p.profile +
      '. Updates can change what the agent runs.',
    (v) => ({
      ...agent(p),
      source: 'clawhub',
      ...(slug ? { slug } : { all: true }),
      ...(v.force === 'true' ? { force: true } : {}),
    }),
    { danger: true, timeout: 95000 },
  )
}
const stage = (s: Data): ClawRow['status'] =>
  s.disabled ? { label: 'Off' }
    : s.eligible === false ? { label: 'Missing requirements', tone: 'wait' }
    : { label: 'Ready', tone: 'good' }
const state = (s: Data) =>
  parts(
    s.blockedByAllowlist ? 'Blocked by allowlist' : '',
    s.blockedByAgentFilter ? 'Blocked for this agent' : '',
    s.platformIncompatible ? 'Incompatible platform' : '',
  )
// Where a skill came from, without the gateway’s own name in front.
const from = (s: Data) => sentence(text(s.source).replace(/^openclaw-/, ''))
function installed(key: string, title: string) {
  return screen(title, async (p) => {
    const data = await p.call('skills.status', agent(p))
    const s = rows(data.skills).find((item) => skillKey(item) === key)
    if (!s) throw Error('This skill is no longer installed.')
    const hub = record(s.clawhub),
      slug = text(hub.slug)
    const name = label(s, 'name', 'skillKey')
    const missing = record(s.missing)
    const bins = [...strings(missing.bins), ...strings(missing.anyBins)]
    const verdicts = await p.optional('skills.securityVerdicts', agent(p)).catch(() => undefined)
    const verdict = rows(verdicts?.items).find(
      (item) => label(item, 'slug', 'requestedSlug') === (slug || key),
    )
    p.group('Skill', [
      { ...row(
        name,
        parts(state(s), from(s), s.description, hub.installedVersion, s.primaryEnv),
        p.operation(
          s.disabled ? 'Enable skill' : 'Disable skill',
          'skills.update',
          [],
          (s.disabled ? 'Enable ' : 'Disable ') + name + ' in this gateway’s skill configuration.',
          { skillKey: key, enabled: !!s.disabled },
          { sensitive: true },
        ),
        !!slug && hubUpdate(p, slug),
        !!s.homepage && openLink(p, text(s.homepage), 'skills.status', 'write', 'Open homepage'),
      ), status: stage(s) },
      !!verdict &&
        row(
          'Security review',
          parts(verdict?.decision, verdict?.securityStatus, strings(verdict?.reasons).join(', ')),
          openLink(
            p,
            label(verdict, 'securityAuditUrl', 'skillUrl'),
            'skills.securityVerdicts',
            'write',
            'Open audit',
          ),
        ),
      Object.values(missing).some((value) => strings(value).length) &&
        body('Missing requirements', pretty(missing)),
      ...rows(s.install)
        .filter(
          (opt) =>
            opt.id &&
            bins.length &&
            (!strings(opt.bins).length || strings(opt.bins).some((b) => bins.includes(b))),
        )
        .map((opt) =>
          row(
            label(opt, 'label', 'id'),
            parts(opt.kind, strings(opt.bins).join(', ')),
            p.operation(
              'Install requirements',
              'skills.install',
              [],
              'Run the dependency installer on the gateway for ' +
                name +
                ' · ' +
                parts(opt.kind, opt.label, opt.id),
              { ...agent(p), name, installId: opt.id, timeoutMs: 90000 },
              { danger: true, timeout: 95000 },
            ),
          ),
        ),
    ])
    p.group('Credentials', [
      row(
        'Skill access',
        text(s.primaryEnv) || 'Stored by the gateway',
        p.operation(
          'Set API key',
          'skills.update',
          [secretField('key', 'Skill API key')],
          'Replace the API key used by ' + name + '.',
          (v) => ({ skillKey: key, apiKey: v.key }),
        ),
        p.operation(
          'Clear API key',
          'skills.update',
          [],
          'Clear the saved key for ' + name + '.',
          { skillKey: key, apiKey: '' },
          { danger: true },
        ),
        p.operation(
          'Set environment',
          'skills.update',
          [
            {
              ...longField(
                'env',
                'Environment values',
                '',
                false,
                'One NAME=value per line. Empty values delete saved variables on OpenClaw.',
              ),
              private: true,
            },
            toggle(
              'allowRemove',
              'Remove variables with empty values',
              false,
              'OpenClaw deletes keys submitted with an empty or blank value.',
            ),
          ],
          'Update environment values for ' + name + '.',
          (v) => {
            const entries = parseDotEnv(v.env)
            const removals = entries.filter((e) => !e.value.trim()).map((e) => e.name)
            if (removals.length && v.allowRemove !== 'true')
              throw Error(
                'Empty or blank values remove saved variables on OpenClaw (' +
                  removals.join(', ') +
                  '). Enable “Remove variables with empty values” to confirm deletion.',
              )
            return {
              skillKey: key,
              env: Object.fromEntries(entries.map((e) => [e.name, e.value])),
            }
          },
          {
            summarize: (v) => {
              const entries = parseDotEnv(v.env)
              const removals = entries.filter((e) => !e.value.trim()).map((e) => e.name)
              if (removals.length && v.allowRemove !== 'true')
                throw Error(
                  'Empty or blank values remove saved variables on OpenClaw (' +
                    removals.join(', ') +
                    '). Enable “Remove variables with empty values” to confirm deletion.',
                )
              return entries.map((e) => [
                e.name,
                e.value.trim() ? 'Provided privately' : 'Remove saved variable',
              ])
            },
          },
        ),
      ),
    ])
    if (at(s, 'skillCard', 'present'))
      await p.part('Skill card', async () => {
        const card = await p.optional('skills.skillCard', { ...agent(p), skillKey: key })
        if (card) p.group('Skill card', [body(name, string(card.content))])
      })
  })
}
function hubDetail(item: Data) {
  const ref = label(item, 'installRef', 'slug')
  const slug = text(item.slug)
  return screen(label(item, 'displayName', 'slug'), async (p) => {
    const detail = await p.optional('skills.detail', {
      slug: ref,
      ...(item.version ? { version: item.version } : {}),
    })
    const installRef = text(detail?.installRef) || ref
    const version = text(
      item.version ?? at(detail, 'selectedRelease', 'version') ?? at(detail, 'latestVersion', 'version'),
    )
    const owner = text(at(detail, 'owner', 'handle') ?? item.ownerHandle)
    const trust = parts(
      item.trustState,
      at(detail, 'security', 'status') ?? at(detail, 'moderation', 'status'),
      strings(detail?.warnings).join(' · '),
    )
    const latest = at(detail, 'latestVersion', 'changelog') ?? at(detail, 'selectedRelease', 'changelog')
    const summary = parts(installRef, version, owner, trust)
    p.group('ClawHub', [
      row(
        text(at(detail, 'skill', 'displayName') ?? item.displayName) || slug,
        parts(summary, at(detail, 'skill', 'summary') ?? item.summary),
        p.operation(
          'Install skill',
          'skills.install',
          [],
          'Install a third-party skill for ' +
            p.profile +
            '. Review the source and security findings. ' +
            summary,
          {
            source: 'clawhub',
            slug: installRef,
            ...agent(p),
            timeoutMs: 90000,
            ...(version ? { version } : {}),
          },
          { danger: true, timeout: 95000 },
        ),
        !item.installOnly && importSkill(p, installRef, slug, version),
      ),
      !!latest && body('Release notes', text(latest)),
    ])
  })
}
function hub(query: string) {
  return screen('ClawHub', async (p) => {
    const response = await p.call('skills.search', { limit: 30, ...(query ? { query } : {}) })
    const seen = new Set<string>()
    const items = rows(response.results).filter((item) => {
      const key = label(item, 'installRef', 'slug')
      return !!key && !seen.has(key) && !!seen.add(key)
    })
    p.group(
      query ? 'Results for “' + query + '”' : 'Featured skills',
      items.length
        ? items.map((item) => {
            const title = label(item, 'displayName', 'slug')
            return row(
              title,
              parts(item.ownerHandle, item.version, item.trustState, item.summary),
              p.link('Inspect ' + title, hubDetail(item)),
            )
          })
        : [row('No matching skills')],
    )
  })
}
function tools(sessionKey?: string) {
  return screen(sessionKey ? 'Conversation tools' : 'Tool catalog', async (p) => {
    const method = sessionKey ? 'tools.effective' : 'tools.catalog'
    const data = await p.call(method, {
      ...agent(p),
      ...(sessionKey ? { sessionKey } : { includePlugins: true }),
    })
    if (
      (data.agentId && data.agentId !== p.profile) ||
      (data.sessionKey && sessionKey && data.sessionKey !== sessionKey)
    )
      throw Error('The tool set belongs to another conversation.')
    const notices = Array.isArray(data.notices)
      ? data.notices.map((item) => text(item) || text(record(item).message))
      : []
    p.group('Tool access', [
      row(
        sessionKey || p.profile,
        parts(
          data.profile,
          rows(data.profiles)
            .map((pr) => label(pr, 'label', 'id'))
            .join(', '),
          ...notices,
        ),
      ),
    ])
    for (const group of rows(data.groups)) {
      p.group(
        label(group, 'label', 'name', 'id'),
        rows(group.tools).map((t) => {
          const id = label(t, 'label', 'name', 'id')
          return row(
            id,
            parts(t.description, t.source, t.pluginId, t.id !== id ? t.id : ''),
            p.link(
              'Tool details',
              screen(id, (page) => {
                page.group('Details', [body(id, pretty(t))])
              }),
            ),
          )
        }),
      )
    }
  })
}
export async function skillManager(p: Page) {
  const choices = await chats(p, 30)
  const data = await p.optional('skills.status', agent(p))
  const skills = rows(data?.skills).filter((s) => !!skillKey(s))
  p.group('Discovery', [
    row(
      'Skills and tools',
      data && parts(
        skills.length + ' installed',
        skills.filter((s) => !s.disabled && s.eligible !== false).length + ' ready',
      ),
      p.can('skills.search') &&
        p.link('Search ClawHub', (v) => hub(v.query), [
          textField('query', 'Find skills', '', true, 'Leave empty for featured skills.'),
        ]),
      skills.some((s) => at(s, 'clawhub', 'slug')) && hubUpdate(p),
      p.can('tools.catalog') && p.link('Tool catalog', tools()),
      p.can('tools.effective') &&
        choices.length > 0 &&
        p.link('Conversation tools', (v) => tools(v.session), [pick('session', 'Conversation', choices)]),
    ),
  ])
  await p.part('Curator', async () => {
    let curator: Data | undefined
    try {
      curator = await p.optional('skills.curator.status')
    } catch (e) {
      const code = (e as { code?: string })?.code
      if (code === 'INVALID_REQUEST' || code === 'UNKNOWN_METHOD') return
      throw e
    }
    if (curator)
      p.group('Curator', [
        row(
          'Skill health',
          parts(
            text(at(curator, 'counts', 'active') ?? 0) + ' active',
            text(at(curator, 'counts', 'stale') ?? 0) + ' stale',
            text(at(curator, 'counts', 'archived') ?? 0) + ' archived',
            some(rows(curator.overlaps).length, 'overlap'),
          ),
        ),
      ])
  })
  p.group(
    'Installed skills',
    skills.map((s) => {
      const name = label(s, 'name', 'skillKey')
      return { ...row(
        name,
        parts(state(s), from(s), s.description),
        p.link('Manage ' + name, installed(skillKey(s), name)),
      ), ...(s.emoji ? { emoji: safe(s.emoji, 8) } : {}), status: stage(s) }
    }),
  )
}
