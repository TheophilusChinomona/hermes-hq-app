import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename } from 'node:path'
import { taskLink, normalizeTaskList, type TaskDocumentInput, type TaskList } from '../src/shared/tasks'
import type { FilePreview } from '../src/shared/types'
import type { Files } from './files'

type Target = { profile: string; id: string; rev: number }
export type StoreDocument = Target &
  (
    | { action: 'file'; name: string; data: string }
    | { action: 'link'; url: string; title: string }
    | { action: 'preview' | 'detach'; item: string }
  )
export type StoreDocumentResponse = { list?: TaskList; path?: string; root?: string; remote?: boolean }
type DocumentHost = {
  available: (profile: string, write: boolean) => boolean
  scope?: (write: boolean) => string | undefined
  remotePreview?: (request: Target & { item: string }) => Promise<FilePreview>
  store: (request: StoreDocument) => Promise<StoreDocumentResponse>
  pick: () => Promise<string | undefined>
  /** The path behind a file this window already picked or was given. */
  shared?: (file: unknown) => string | undefined
  files: Pick<Files, 'inspectTile' | 'inspect'>
}

const limit = 10 * 1024 * 1024
const valid = (key: unknown) => typeof key === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(key)

// Task operations accept IDs only. Paths and bytes come from the system
// picker or the installed task store, never an IPC argument.
export function taskDocuments(host: DocumentHost) {
  const active = new Set<string>()
  return async (request: TaskDocumentInput): Promise<{ list?: TaskList; preview?: FilePreview }> => {
    const { profile, id, rev, action } = request
    const write = action !== 'preview'
    const lease = host.scope?.(write)
    const check = () => {
      if (host.scope && (!lease || lease !== host.scope(write))) throw Error('Reopen the original task.')
      if (!host.available(profile, write) || !valid(id) || !Number.isSafeInteger(rev) || rev < 0)
        throw Error('Reopen the task on its original gateway.')
    }
    check()
    if (write && active.has(id)) throw Error('Wait for the current attachment to finish.')
    if (write) active.add(id)
    try {
      const target = { profile: 'default', id, rev }
      let change: StoreDocument
      if (action === 'file' || action === 'shared') {
        const picked = action === 'file' ? await host.pick() : host.shared?.(request.file)
        if (!picked && action === 'shared') throw Error('Choose a task attachment.')
        if (!picked) return {}
        check()
        const file = await open(picked, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
        try {
          const before = await file.stat()
          if (!before.isFile() || !before.size || before.size > limit)
            throw Error('Choose a nonempty file up to 10 MB.')
          const bytes = Buffer.alloc(before.size)
          let count = 0
          while (count < bytes.length) {
            const part = await file.read(bytes, count, bytes.length - count, count)
            if (!part.bytesRead) break
            count += part.bytesRead
          }
          const after = await file.stat()
          if (count !== bytes.length || before.size !== after.size || before.ctimeMs !== after.ctimeMs)
            throw Error('The file changed. Choose it again.')
          change = { ...target, action: 'file', name: basename(picked), data: bytes.toString('base64') }
        } finally {
          await file.close()
        }
      } else if (action === 'link') {
        const url = taskLink(request.url)
        if (!url || url.length > 2000 || typeof request.title !== 'string' || request.title.length > 200)
          throw Error('Enter a web address without a username or password and a short title.')
        change = { ...target, action, url, title: request.title.trim() }
      } else if ((action === 'preview' || action === 'detach') && valid(request.item)) {
        change = { ...target, action, item: request.item }
      } else {
        throw Error('Choose a task attachment.')
      }
      check()
      if (change.action === 'preview' && host.remotePreview) {
        // Never send a gateway path to the Mac's local file inspector.
        const preview = await host.remotePreview({ profile, id, rev, item: change.item })
        check()
        return { preview }
      }
      const result = await host.store(change)
      if (action === 'preview') {
        check()
        const { path, root, remote } = result
        if (remote) throw Error('Open this attachment on the remote gateway computer.')
        if (!path) throw Error('This attachment is no longer available.')
        // Bot-supplied paths need a separate file grant. Only a verified
        // copy inside this task's own folder can skip that requirement.
        if (!root) return { preview: await host.files.inspect(path) }
        if ((await realpath(path)) !== path) throw Error('Reopen the current attachment.')
        return { preview: await host.files.inspectTile(path, true, root) }
      }
      if (!result.list) throw Error('Refresh Tasks to check the current attachments.')
      // The scoped gateway adapter already normalized the HTTP response.
      // Projecting it a second time drops sourceProfile and suggestions.
      return { list: host.scope ? result.list : normalizeTaskList(result.list) }
    } finally {
      if (write) active.delete(id)
    }
  }
}
