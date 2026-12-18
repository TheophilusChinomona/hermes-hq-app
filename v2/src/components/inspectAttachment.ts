import type { Attachment, ChatRef, FilePreview, FolderRef } from '../shared/types'
import { isOpenClaw, isRemote } from '../shared/availability'
import { get } from '../store'

type Input = Attachment & { folderRef?: FolderRef }
type Pin = NonNullable<ReturnType<typeof get>['fileSource']>['pin']

// Both viewers are user-initiated. Bind remote paths to the source chat
// before the first await, even when a second viewer opens in another pane.
export async function inspectAttachment(
  file: Input,
  pin?: Pin,
  chat?: ChatRef,
): Promise<FilePreview & { path?: string }> {
  const { viewer, host, fileSource } = get()
  const owner = chat ?? (viewer && { profile: viewer.profile, sid: fileSource?.sid || viewer.sid })
  if (file.mime === 'text/uri-list') return { name: file.name, type: 'other', path: file.path, size: 0 }
  if (file.taskFile) {
    const result = await window.hq.call('taskDocument', { ...file.taskFile, action: 'preview' })
    if (!result.preview) throw Error('Reopen the attachment in Tasks.')
    return result.preview
  }
  if (file.indexed) return window.hq.call('artifactPreview', file.indexed)
  if (file.folderRef) return window.hq.call('folderPreview', file.folderRef)
  if (pin) return window.hq.call('tilePreview', { profile: pin.profile, id: pin.id, media: true })
  const path = file.roomFile ? (await window.hq.call('getGroupFile', file.roomFile)).path : file.path
  if (path && isRemote(host) && !file.roomFile && file.id.startsWith('path:')) {
    if (isOpenClaw(host)) throw Error('Ask the Bot to attach this file to the chat.')
    if (!owner?.sid) throw Error('Reopen the file in its original chat.')
    return window.hq.call('remotePreview', { profile: owner.profile, sid: owner.sid, path })
  }
  if (path) return { ...(await window.hq.call('inspect', { path })), path }
  return {
    type: file.mime.startsWith('image/') ? 'image' : 'text',
    data: file.url,
    name: file.name,
    size: file.bytes,
  }
}
