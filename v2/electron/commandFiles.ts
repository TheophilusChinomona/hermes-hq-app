import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import type { SideAttachment } from '../vendor/hermes/gateway-contract.generated'
import type { Attachment } from '../src/shared/types'
import { record, string } from '../src/shared/identity'
import { noFiles } from '../src/shared/commandPlan'
import type { Files } from './files'

export type CommandFiles = { text: string; attachments?: SideAttachment[] }
export type StageCommandFiles = (client: GatewayClient, profile: string, sid: string, files: Attachment[]) =>
  Promise<Awaited<ReturnType<Files['attach']>>>

/** Pictures travel beside the command. Every other file is a reference in its text. */
export function commandFiles(text: string, staged: Awaited<ReturnType<Files['attach']>>): CommandFiles {
  const refs = [staged.memo, ...staged.refs].filter(Boolean).join('\n')
  const body = [refs, text].filter(Boolean).join('\n\n') +
    (staged.context ? '\n\n--- Attached Context ---\n\n' + staged.context : '')
  return {
    text: body,
    ...(staged.images.length
      ? { attachments: staged.images.map(({ path, mime }) => ({ path, mime: mime || 'image/png' })) }
      : {}),
  }
}

/** A gateway from before v1.1.0 rejects the key instead of dropping the files. */
export function invalidParams(error: unknown, field?: string) {
  const { code, data, message } = record(error)
  const words = string(message) || (error instanceof Error ? error.message : '')
  const refused = code === 4000 || code === -32602 ||
    (code === 4001 && record(data).reason === 'invalid_params') || /\binvalid[_ ]params\b/i.test(words)
  if (!refused) return false
  return !field || record(data).field === field || JSON.stringify([words, data]).includes(field)
}
export function filesRefusal(error: unknown, name: string) {
  if (!invalidParams(error)) return
  const detail = string(record(record(error).data).detail)
  if (/does not take attachments/i.test(detail + string(record(error).message))) return noFiles(name)
  // This gateway knows the field and rejected one of the files.
  if (record(record(error).data).field === 'attachments' && detail) return detail.slice(0, 300)
  return oldFilesGateway
}
export const oldFilesGateway = 'This gateway can’t use files with that command yet. Update Hermes and try again. Your files are still in the draft.'
