import { folderName } from './folderPath'
import { editTools, plainDiff } from './changedFiles'
import { record, string } from './identity'

// What a coding chat did, read from its saved tool results: commits, failed checks, pull requests and
// edits. The iPhone builds the same list by the same rules. A result that is cut, hidden, failed or
// still running proves nothing, so it is left out.
// `note` is the tool's own words. Counts of checks are worded where they are shown.
export type CodingEvent = { time: number; note: string } & (
  | { kind: 'commit'; sha: string; title: string }
  | { kind: 'checks'; failed: string[]; passed: number }
  | { kind: 'request'; number: string }
  | { kind: 'edit'; files: Record<string, string> }
)
export type CodingHistory = { events: CodingEvent[]; partial: boolean }

type Data = Record<string, unknown>
const largest = 24000
const bytes = (text: string) => new TextEncoder().encode(text).length
const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const object = (value: unknown): Data | undefined => {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Data
  if (typeof value !== 'string' || !value.trim().startsWith('{')) return undefined
  const parsed = parse(value)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Data) : undefined
}
const truthy = (value: unknown) => Array.isArray(value) || !!value
const hiddenKinds = new Set(['hidden', 'internal', 'auto_continue', 'content_refused', 'failed_turn'])
const hiddenFlags = [
  'model_only',
  'modelOnly',
  'archived',
  'compacted',
  'content_truncated',
  'truncated',
  'pending',
  'is_error',
  'commentary_withheld',
]
function visible(row: Data) {
  const metadata = object(row.display_metadata)
  return (
    !hiddenKinds.has(string(row.display_kind)) &&
    !hiddenFlags.some((key) => row[key] === true) &&
    row.active !== false &&
    row.active !== 0 &&
    !Object.hasOwn(row, 'display_content') &&
    !truthy(row.display_payload_ref) &&
    metadata?.model_only !== true &&
    metadata?.commentary_withheld !== true &&
    row.channel !== 'analysis' &&
    string(row.phase).toLowerCase() !== 'analysis'
  )
}
const seconds = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? (value < 1e11 ? value : value / 1000) : undefined
const rowId = (row: Data) =>
  [row.row_id, row.id].find((id): id is number => Number.isSafeInteger(id) && Number(id) > 0) ?? 0
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && !!item) : []

function editedPath(args: Data, diff: string) {
  for (const key of ['path', 'file_path', 'file', 'filepath', 'target_file'])
    if (string(args[key]).trim()) return string(args[key]).trim()
  const name = /^\+\+\+ (?!\/dev\/null)(?:b\/)?([^\t\n]+)/m.exec(diff)?.[1].trim()
  return name || undefined
}
const base = (path: string) => folderName(path)

function terminalEvent(command: string, result: Data, time: number): CodingEvent | undefined {
  const raw = result.output
  if (
    typeof raw !== 'string' ||
    bytes(raw) > largest ||
    result.background === true ||
    result.interrupted === true ||
    truthy(result.truncated)
  )
    return
  const lines = plainDiff(raw).split('\n').filter(Boolean)
  const exit = result.exit_code
  if (exit === 0 && /(?:^|&&\s*|;\s*|\n\s*)git\s+(?:-C\s+\S+\s+)?commit(?:\s|$)/.test(command)) {
    for (const [i, line] of lines.entries()) {
      const hit = /^\[([^\x00-\x1F]{1,512}?)(?: \(root-commit\))? ([a-fA-F0-9]{7,64})\] (.+)$/.exec(line)
      if (!hit || !/[^0]/.test(hit[2])) continue
      const counts = /^(\d+ files?) changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?$/.exec(
        lines[i + 1]?.trim() ?? '',
      )
      return {
        kind: 'commit',
        sha: hit[2],
        time,
        title: hit[3].slice(0, 300),
        note:
          hit[1] + ' · ' + hit[2] + (counts ? ` · ${counts[1]}  +${counts[2] ?? 0}  −${counts[3] ?? 0}` : ''),
      }
    }
    return
  }
  if (exit === 0 && /^gh\s+pr\s+create(?:\s|$)/.test(command)) {
    const hit = /^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/pull\/([1-9]\d*)$/.exec(lines.at(-1) ?? '')
    return hit ? { kind: 'request', number: hit[1], time, note: 'GitHub' } : undefined
  }
  if (exit === 1 && /^gh\s+pr\s+checks(?:\s|$)/.test(command)) {
    const checks = lines.map((line) => line.split('\t'))
    if (
      !checks.every(
        ([name, state]) =>
          !!name &&
          name.length <= 512 &&
          !/[\x00-\x1F]/.test(name) &&
          ['pass', 'fail', 'skipping', 'pending', 'cancel'].includes(state),
      )
    )
      return
    const failed = checks.filter(([, state]) => state === 'fail').map(([name]) => name.slice(0, 120))
    if (failed.length)
      return {
        kind: 'checks',
        failed,
        passed: checks.filter(([, state]) => state === 'pass').length,
        time,
        note: '',
      }
  }
}

/** `rows` run oldest first. `started` is when the chat began, so work copied from an earlier chat is not its own. */
export function codingEvents(
  rows: unknown[],
  {
    profile,
    id,
    started,
    forkAfter,
  }: {
    profile: string
    id: string
    started?: number
    forkAfter?: number
  },
): CodingEvent[] {
  const calls = new Map<string, Data>()
  const events: CodingEvent[] = []
  for (const value of rows) {
    const row = record(value)
    if (forkAfter && rowId(row) <= forkAfter) continue
    if ([row.profile, row.profile_name].some((name) => typeof name === 'string' && name !== profile))
      throw Error('The gateway returned another Bot’s history.')
    if ((typeof row.session_id === 'string' && row.session_id !== id) || !visible(row)) continue
    const stamp = seconds(row.timestamp)
    if (!forkAfter && started && stamp !== undefined && stamp < started) continue
    if (row.role === 'assistant') {
      for (const item of Array.isArray(row.tool_calls) ? row.tool_calls : []) {
        const call = record(item),
          fn = object(call.function)
        if (string(call.id) && visible(call) && fn && visible(fn)) calls.set(string(call.id), fn)
      }
      continue
    }
    if (row.role !== 'tool' || !stamp || stamp <= 0) continue
    const time = stamp * 1000
    const callId = string(row.tool_call_id),
      call = calls.get(callId)
    calls.delete(callId)
    if (callId && !call) continue
    const meta = object(object(row.display_metadata)?.tool_result_metadata)
    if (truthy(meta?.error) || truthy(meta?.is_error)) continue
    const name = string(row.tool_name) || string(row.name) || string(call?.name)
    if (call && call.name !== name) continue
    const args = object(call?.arguments ?? row.args) ?? {}
    const result = object(row.content ?? row.result) ?? {}
    if (!visible(result) || truthy(result.error)) continue
    if (name === 'terminal') {
      const event = terminalEvent(string(args.command).trim(), result, time)
      if (event) events.push(event)
    } else if (editTools.has(name)) {
      if (
        result.success === false ||
        result.verified === false ||
        result.no_change === true ||
        !(result.success === true || result.ok === true || Number.isSafeInteger(result.bytes_written))
      )
        continue
      const diff = plainDiff(
        string(row.inline_diff) ||
          string(meta?.inline_diff) ||
          string(result.inline_diff) ||
          string(result.diff),
      )
      const paths = new Set(
        ['files_modified', 'files_created', 'files_deleted'].flatMap((key) => strings(result[key])),
      )
      if (!paths.size) {
        const path = editedPath(args, diff) ?? string(result.resolved_path)
        if (path) paths.add(path)
      }
      if (!paths.size) continue
      const files = Object.fromEntries(
        [...paths]
          .slice(0, 100)
          .map((path) => [path, paths.size === 1 && bytes(diff) <= largest ? diff : '']),
      )
      events.push({
        kind: 'edit',
        files,
        time,
        note: Object.keys(files).sort().slice(0, 2).map(base).join(', '),
      })
    }
  }
  return events.reverse().sort((a, b) => b.time - a.time)
}

/** Every file the chat edited, with its latest change. */
export function editedFiles(events: CodingEvent[]) {
  const files = new Map<string, string>()
  // Newest first, so the first change seen for a file is its latest.
  for (const event of events)
    if (event.kind === 'edit')
      for (const [path, diff] of Object.entries(event.files)) if (!files.has(path)) files.set(path, diff)
  return [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}
