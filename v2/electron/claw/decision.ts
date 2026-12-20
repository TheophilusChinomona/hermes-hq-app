import { millis, record, string } from '../../src/shared/identity'
import { at, label, parts, pretty, rows, strings, text, type Data } from './fields'
export const approvalFamilies = ['exec', 'plugin', 'system-agent'] as const
export type ApprovalFamily = (typeof approvalFamilies)[number]
export const prefix = (family: ApprovalFamily) => (family === 'system-agent' ? 'openclaw' : family)
export const decisionId = (item: Data) => label(item, 'id', 'requestId') || text(at(item, 'request', 'id'))
export function decisionRows(d: Data) {
  const list = d.items ?? d.approvals ?? d.pending
  return Array.isArray(list) ? rows(list) : undefined
}
export function decisionInfo(item: Data, family: ApprovalFamily) {
  const request = record(item.request ?? item)
  const shown = record(item.presentation ?? request.presentation)
  const id = decisionId(item)
  const sid =
    label(item, 'sessionKey', 'sourceSessionKey') ||
    text(request.sessionKey) ||
    text(at(item, 'session', 'key'))
  const mismatch = [
    item.sessionKey,
    item.sourceSessionKey,
    request.sessionKey,
    request.sourceSessionKey,
    at(item, 'session', 'key'),
  ].some((k) => k && k !== sid)
  const invalid =
    mismatch ||
    !id ||
    id.length > 512 ||
    [item.kind, shown.kind].some((k) => k && k !== family) ||
    [item.id, item.requestId, request.id].some((k) => k && k !== id)
  const command = string(
    shown.commandText ??
      request.commandText ??
      request.commandPreview ??
      request.command ??
      item.commandText ??
      item.command,
  )
  const title = label(shown, 'title') || label(request, 'title', 'summary') || label(item, 'title', 'summary')
  const description =
    label(shown, 'description') ||
    label(request, 'description', 'reason') ||
    label(item, 'description', 'reason')
  const layers = [item, request, shown, record(request.presentation)]
  const scope = item.scope ?? shown.scope ?? request.scope
  // A participant grant changes who can act in a session. An ordinary
  // command confirmation cannot describe or authorize that change.
  const participant = layers.some((value) => record(value.scope).kind === 'participant-session-grant')
  const warnings = strings(
    at(request, 'commandAnalysis', 'warningLines') ?? at(item, 'commandAnalysis', 'warningLines'),
  )
  const detail = [
    title,
    description,
    command,
    request.pluginId,
    shown.host || request.host,
    shown.nodeId || request.nodeId,
    request.cwd,
    shown.warningText,
    ...warnings,
    scope ? pretty(scope) : '',
  ]
    .map(string)
    .filter((s, i, all) => s && all.indexOf(s) === i)
    .join('\n')
  const expiry = item.expiresAtMs ?? item.expiresAt ?? request.expiresAtMs
  const expiresAt = millis(expiry) || (typeof expiry === 'string' ? Date.parse(expiry) || 0 : 0)
  const allowed = layers.map((value) => value.allowedDecisions).filter((v) => v !== undefined)
  const accepts = (id: string) =>
    (!participant || id === 'deny') &&
    (allowed.length ? allowed.every((items) => Array.isArray(items) && items.includes(id)) : id !== 'allow-always')
  const choices = [accepts('allow-once') && 'once', accepts('deny') && 'deny'].filter((s): s is string => !!s)
  return {
    id,
    sid,
    invalid,
    request,
    shown,
    command,
    title: parts(title || command || description || id),
    detail,
    choices,
    expiresAt,
    expired: expiry != null && expiresAt <= Date.now(),
  }
}
