import { record, string } from './identity'
import type { Message } from './types'

export type StepOutput = {
  error: string
  output: string
  errorOutput: string
  exitCode?: number
  rest: string
}
const nothing = new Set(['', '0', 'false', 'none', 'null', 'nil', 'ok', 'success', 'n/a', 'na'])
const command = (name?: string) => name === 'terminal' || name === 'execute_code'

function errorText(value: unknown): string {
  if (typeof value === 'string') return nothing.has(value.trim().toLowerCase()) ? '' : value
  const row = record(value)
  return [row.message, row.error, row.detail, row.reason].map(string).find((text) => text.trim()) ?? ''
}

const pageSize = 20_000
/** For a result too long to keep whole: how the command ended, from the complete text. */
export function commandExit(name: string | undefined, raw: unknown): Message['exit'] {
  if (!command(name)) return
  const text = typeof raw === 'string' ? raw : undefined
  if (
    text !== undefined &&
    (text.length <= pageSize || text.length > 8 * 1024 * 1024 || !text.trimStart().startsWith('{'))
  )
    return
  let row: Record<string, unknown>
  try {
    row = record(text === undefined ? raw : JSON.parse(text))
  } catch {
    return
  }
  const code =
    typeof row.exit_code === 'number' && Number.isInteger(row.exit_code) && row.exit_code !== 0
      ? row.exit_code
      : undefined
  const stderr = string(row.stderr).trim() ? string(row.stderr) : ''
  if (code === undefined && !stderr) return
  return {
    ...(code !== undefined && { code }),
    ...(stderr && { stderr: stderr.length > 8000 ? stderr.slice(0, 8000) + '\n…' : stderr }),
  }
}

const read = new WeakMap<Message, StepOutput | undefined>()
/** A step's result in its parts: what it printed, its error output and its exit code. Nothing when the
 * gateway sent plain text, or only the start of the result. */
export function stepOutput(call: Message): StepOutput | undefined {
  if (read.has(call)) return read.get(call)
  const parsed = split(call)
  read.set(call, parsed)
  return parsed
}
function split({ name, result, outputToken, partialOutput, toolFailed }: Message): StepOutput | undefined {
  if (!result || outputToken || partialOutput || !result.trimStart().startsWith('{')) return
  let row: Record<string, unknown>
  try {
    row = record(JSON.parse(result))
  } catch {
    return
  }
  const source = ['stdout', 'output', 'content'].find((key) => typeof row[key] === 'string')
  const code = row.exit_code
  if (!source && typeof row.stderr !== 'string') return
  const output = source ? string(row[source]) : ''
  const errorOutput = string(row.stderr).trim() ? string(row.stderr) : ''
  const failure = toolFailed ? errorText(row.error) : ''
  const more = Object.entries(row).filter(
    ([key, value]) =>
      key !== source &&
      value != null &&
      value !== '' &&
      !(
        key === 'stderr' ||
        (key === 'exit_code' && (command(name) || value === 0)) ||
        (key === 'error' && (failure || !errorText(value)))
      ),
  )
  return {
    error: failure && failure !== output && failure !== errorOutput ? failure : '',
    output,
    errorOutput,
    ...(command(name) &&
      typeof code === 'number' &&
      Number.isInteger(code) &&
      code !== 0 && { exitCode: code }),
    rest: more.length ? JSON.stringify(Object.fromEntries(more), null, 2) : '',
  }
}

/** The code a command ended with, when it says something went wrong. */
export const stepExit = (call: Message) =>
  command(call.name) ? (stepOutput(call)?.exitCode ?? call.exit?.code) : undefined
