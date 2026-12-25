import { FileDiff, FolderOpen } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { placeTone } from '../icons/catalog'
import { folderHint, folderKey } from '../shared/folderPreferences'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import type { ChatRef, FolderGrant } from '../shared/types'
import { get, set, toast, useHQ } from '../store'
import { Spinner } from './ui'

// Changes starts in the folder this chat works in. On this Mac the system
// picker confirms it, because a folder is only ever shared by choosing it.
export function ReviewChanges({ profile, sid, choose }: ChatRef & { choose: (grant: FolderGrant) => void }) {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const saved = useHQ((s) => folderHint(s.prefs.appearance[folderKey('files', profile)]))
  const live = useRef(true)
  const started = useRef(false)
  const open = useCallback(async () => {
    wait(true)
    fail('')
    try {
      const folder = await window.hq.call('folderOpen', { profile, sid, startAt: saved || undefined })
      if (!folder) return
      const { workspace, filesView } = get()
      if (
        live.current &&
        workspace?.page === 'files' &&
        workspace.profile === profile &&
        filesView?.page === 'changes'
      )
        choose({ ...folder, jump: { changes: true } })
      else void window.hq.call('folderClose', { grant: folder.grant }).catch(toast)
    } catch (e) {
      if (live.current) fail(errorText(e))
    } finally {
      if (live.current) wait(false)
    }
  }, [profile, sid, saved, choose])
  useEffect(() => {
    live.current = true
    if (!started.current) {
      started.current = true
      void open()
    }
    return () => {
      live.current = false
    }
  }, [open])
  return (
    <div className="library-empty" role="status">
      {busy ? <Spinner size={30} /> : <FileDiff size={30} data-hq-tone={placeTone('files')} />}
      <h3>{uiText('Changes')}</h3>
      <p>{uiText('Choose a project folder to see what changed in it since the last commit.')}</p>
      {error && <p role="alert">{errorWords(error)}</p>}
      <div className="file-tools">
        <button className="secondary" onClick={() => set({ filesView: undefined })}>
          {uiText('Show all files')}
        </button>
        <button className="primary" disabled={busy} onClick={() => void open()}>
          <FolderOpen size={15} /> {uiText('Choose folder')}
        </button>
      </div>
    </div>
  )
}
