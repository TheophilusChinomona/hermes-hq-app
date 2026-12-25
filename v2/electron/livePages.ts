import { record, string } from '../src/shared/identity'
import type { Message } from '../src/shared/types'

/** Pairs a tool's arguments with its result, so a page it wrote can be opened before the chat is read again. */
export class LivePages {
  private args = new Map<string, { name: string; args: string }>()
  private key(profile: string, sid: string, p: Record<string, unknown>) {
    const id = string(p.tool_id) || string(p.tool_call_id)
    return id && JSON.stringify([profile, sid, id])
  }
  private input(p: Record<string, unknown>) {
    const args = Object.keys(record(p.args)).length ? JSON.stringify(p.args) : string(p.args_text)
    return args.length <= 262144 ? args : ''
  }
  start(profile: string, sid: string, p: Record<string, unknown>) {
    const key = this.key(profile, sid, p)
    if (!key) return
    this.args.set(key, { name: string(p.name) || string(p.tool_name), args: this.input(p) })
    if (this.args.size > 200) this.args.delete(this.args.keys().next().value!)
  }
  finish(profile: string, sid: string, p: Record<string, unknown>): Message | undefined {
    const key = this.key(profile, sid, p)
    const begun = key ? this.args.get(key) : undefined
    if (key) this.args.delete(key)
    const name = string(p.name) || string(p.tool_name) || begun?.name
    if (!name) return
    const result =
      string(p.result_text) ||
      (typeof p.result === 'string' ? p.result : p.result == null ? '' : JSON.stringify(p.result)) ||
      string(p.summary)
    return {
      id: 'live',
      role: 'tool',
      time: 0,
      text: '',
      name,
      args: this.input(p) || begun?.args,
      result,
      inlineDiff: string(p.inline_diff) || undefined,
      toolFailed: !!p.is_error,
    }
  }
}
