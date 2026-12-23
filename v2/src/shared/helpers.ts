import type { SubagentSnapshot, SubagentStatus } from '../../vendor/hermes/gateway-contract.generated'
import { millis, string } from './identity'

type Step = { at: number; text: string; tool: string }
export interface Helper {
  id: string
  goal: string
  status: SubagentStatus | 'inactive'
  start: number
  end?: number
  model?: string
  tools: number
  lastTool?: string
  steps: Step[]
  summary?: string
  files: string[]
  steer?: boolean
  missed?: boolean
  draft?: string
  output?: string
  feedback?: string
  busy?: boolean
  /** Local to this chat. Reading one report must not clear another failure. */
  failureRead?: boolean
}

export const liveHelper = (h: Helper) => h.status === 'running' || h.status === 'queued'
const statuses = ['running', 'queued', 'completed', 'interrupted', 'timeout', 'failed', 'error']
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const files = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])

// A helper may outlive the parent reply. Only a child completion or a fresh
// roster can end it. A retired child cannot be revived by replay.
export function helperEvent(rows: Helper[], type: string, p: Record<string, unknown>, now: number) {
  const id = string(p.subagent_id)
  const old = rows.find((h) => h.id === id)
  if (!id || (old && !liveHelper(old) && old.status !== 'inactive')) return rows
  // A list response can precede the last event. Accept its eventual report.
  if (old?.status === 'inactive' && !['snapshot', 'subagent.complete', 'subagent.start'].includes(type))
    return rows
  const status = statuses.find((s) => s === p.status) as SubagentStatus | undefined
  const tool = string(p.tool_name)
  const text =
    type === 'subagent.tool'
      ? string(p.tool_preview) || string(p.text)
      : type === 'subagent.progress'
        ? string(p.text)
        : ''
  const step = tool || text
  const next: Helper = {
    ...old,
    end: undefined,
    missed: false,
    id,
    status:
      type === 'subagent.complete'
        ? status && !['running', 'queued'].includes(status)
          ? status
          : 'completed'
        : status || (type === 'subagent.spawn_requested' ? 'queued' : 'running'),
    start: old?.start ?? (millis(p.started_at) || now - count(p.duration_seconds) * 1000),
    goal:
      type === 'snapshot' && old?.goal && old.goal !== 'Delegated task'
        ? old.goal
        : string(p.goal) || old?.goal || 'Delegated task',
    model: string(p.model) || old?.model,
    tools: Math.max(
      count(p.tool_count),
      (old?.tools || 0) + (type === 'subagent.tool' && p.tool_count == null ? 1 : 0),
    ),
    lastTool: tool || old?.lastTool || string(p.last_tool),
    steer: typeof p.accepting_steer === 'boolean' ? p.accepting_steer : old?.steer,
    steps: step
      ? [...(old?.steps ?? []), { at: now, text: text.slice(0, 2048), tool }].slice(-100)
      : (old?.steps ?? []),
    files: [...new Set([...(old?.files || []), ...files(p.files_read), ...files(p.files_written)])].slice(
      -100,
    ),
    summary: string(p.summary) || old?.summary,
  }
  if (!liveHelper(next)) {
    next.end = count(p.duration_seconds) ? next.start + count(p.duration_seconds) * 1000 : now
    next.busy = false
    next.feedback = undefined
  }
  return old ? rows.map((h) => (h === old ? next : h)) : [...rows, next]
}

export function reconcileHelpers(rows: Helper[], snapshot: SubagentSnapshot[], now: number) {
  const ids = new Set(snapshot.map((h) => h.subagent_id))
  let next = rows.map((h) =>
    liveHelper(h) && !ids.has(h.id)
      ? h.missed
        ? { ...h, status: 'inactive' as const, end: now, busy: false, feedback: undefined }
        : { ...h, missed: true }
      : h,
  )
  for (const item of snapshot) {
    const old = next.find((h) => h.id === item.subagent_id)
    const advanced = item.last_tool && (!old || (item.tool_count ?? 0) > old.tools)
    next = helperEvent(next, 'snapshot', { ...item, tool_name: advanced ? item.last_tool : undefined }, now)
  }
  return next
}
