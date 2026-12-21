import { record } from '../../src/shared/identity'
import { label, parts, rows, text, textField, type Data } from './fields'
import { body, row, screen, type Page, type Screen } from './page'
import { openChat, sessionOf } from './sessions'

function preview(locator: Data, cursor?: string): Screen {
  return screen('Session preview', async p => {
    const data = await p.call('sessions.catalog.read', { ...locator, limit: 100, ...(cursor ? {cursor} : {}) })
    for (const key of ['hostId', 'threadId', 'catalogId'])
      if (data[key] !== undefined && data[key] !== locator[key]) throw Error('The session changed. Refresh the catalog.')
    const messages = rows(data.items).map(item => item.type === 'toolCall'
      ? row('Tool', label(item, 'name', 'toolName'))
      : body(label(item, 'role', 'type') || 'Message', label(item, 'text', 'content', 'output')))
    const next = text(data.nextCursor)
    p.group('Transcript', [
      ...messages, !messages.length && row('No messages available'),
      !!next && next !== cursor && row('More messages', '', p.link('Next page', preview(locator, next))),
    ])
  })
}

function entry(p: Page, catalogId: string, hostId: string, item: Data, caps: Data) {
  const threadId = text(item.threadId)
  if (!threadId) return false
  const agentId = p.profile
  const sourceHomeId = text(item.sourceHomeId)
  const locator = { catalogId, hostId, threadId, agentId, ...(sourceHomeId ? {sourceHomeId} : {}) }
  const name = text(item.name) || threadId
  const existing = text(item.sessionKey)
  const cwd = text(item.cwd)
  const archived = item.archived === true
  const finish = (result: Data) => {
    const key = label(result, 'sessionKey', 'key')
    if (!sessionOf(key, agentId) || (result.agentId && result.agentId !== agentId))
      throw Error('OpenClaw did not identify a conversation for this Bot. Refresh before retrying.')
    p.wire.changedSession?.(key, 'new')
    p.host.chat?.(agentId, key)
    return result.created === false ? 'Session already imported.' : 'Session ready.'
  }
  return row(name, parts(archived && 'Archived' || '', existing ? 'Imported' : '', item.gitBranch, cwd),
    p.can('sessions.catalog.read') && p.link('Preview', preview(locator)),
    existing ? openChat(p, {key:existing, agentId, label:name}, 'sessions.catalog.list') :
      p.operation('Import session', 'sessions.catalog.import', [], 'Import ' + name + ' for @' + agentId + ' and open it.',
        locator, {grant:'write', done:finish, timeout:45000}),
    !archived && (item.canContinue ?? caps.continueSession) === true &&
      p.operation('Continue session', 'sessions.catalog.continue', [], 'Continue ' + name + ' with @' + agentId + '.',
        locator, {grant:'write', timeout:45000, done:result=>{
          if (!result.sessionKey && !result.key && result.ok === true && (!result.agentId || result.agentId === agentId))
            return 'Session continued on ' + hostId + '.'
          return finish(result)
        }}),
    !archived && !!cwd && (item.canOpenTerminal ?? caps.openTerminal ?? caps.startTerminal) === true &&
      p.operation('Start terminal', 'sessions.catalog.startTerminal', [], 'Start a terminal on ' + hostId + ' in ' + cwd + '.',
        {catalogId, hostId, agentId, cwd}, {sensitive:true, done:r=>parts('Attach in Live workspace',r.sessionId ?? r.id)}),
    !archived && (item.canArchive ?? caps.archive) === true &&
      p.operation('Archive external session', 'sessions.catalog.archive', [],
        'Archive ' + name + ' on ' + hostId + '. Confirm that no other runner is using this thread.',
        {...locator, confirmNoOtherRunner:true}, {grant:'write', danger:true, done:'External session archived.'}),
  )
}

export async function externalSessions(p: Page, search = '') {
  const data = await p.call('sessions.catalog.list', {
    agentId:p.profile, allowPartialResults:true, limitPerHost:100, ...(search ? {search} : {}),
  })
  p.group('External sessions', [row('@' + p.profile, search || 'Up to 100 sessions per host',
    p.link('Search sessions', v => screen('Import Sessions', q=>externalSessions(q,v.search)),
      [textField('search','Search external sessions',search,true)]))])
  let found = false
  for (const catalog of rows(data.catalogs)) {
    const catalogId = text(catalog.id)
    if (!catalogId) continue
    if (catalog.error) p.group(catalogId, [row('Could not read the catalog. Refresh to try again.')])
    for (const host of rows(catalog.hosts)) {
      const hostId = label(host,'hostId','id')
      if (!hostId) continue
      found = true
      if (host.pending) p.refreshAfter = 5000
      const sessions = rows(host.sessions)
      p.group(parts(catalog.label || catalogId, host.label || hostId), [
        !!host.pending && row('Scanning sessions…'),
        !!host.error && row('Could not read this host. Refresh to try again.'),
        !sessions.length && !host.pending && !host.error && row('No matching sessions'),
        ...sessions.map(item=>entry(p,catalogId,hostId,item,record(catalog.capabilities))),
      ])
    }
  }
  if (!found) p.group('Catalogs', [row('No external hosts available for this Bot.')])
}
