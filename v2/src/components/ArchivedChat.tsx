import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ArchiveRestore } from 'lucide-react'
import { errorText, storedId } from '../shared/identity'
import type { Thread } from '../shared/types'
import { useHQ } from '../store'
import { changeSession, type SessionRow } from '../sessionActions'
import { archivedPage } from '../sessionPage'

// The review stamp must describe the stored chat. Find its archived row first.
async function archivedRow(t: Thread, sid: string): Promise<SessionRow> {
  const page = await archivedPage(t.profile, t.title || sid)
  const row =
    page.sessions.find((item) => storedId(item) === sid) ??
    (await archivedPage(t.profile, sid)).sessions.find((item) => storedId(item) === sid)
  if (!row) throw Error('Find this chat under Archived in Sessions to restore it.')
  return row
}

// An archived chat opens for reading. Sending waits for an explicit restore.
export function ArchivedChat({ t }: { t: Thread }) {
  const online = useHQ((s) => s.status === 'online')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  async function restore() {
    const sid = t.sid
    if (!sid || busy) return
    wait(true)
    fail('')
    try {
      await changeSession(t.profile, await archivedRow(t, sid), 'restore')
    } catch (e) {
      fail(uiText(errorText(e)))
    } finally {
      wait(false)
    }
  }
  return (
    <div className={error ? 'feedback' : 'feedback archived-note'} role={error ? 'alert' : 'status'}>
      <span>{error || uiText('This chat is archived. Restore it to send a message.')}</span>
      <button disabled={busy || !online || !t.sid} onClick={() => void restore()}>
        <ArchiveRestore size={14} />
        {uiText('Restore chat')}
      </button>
    </div>
  )
}
