import { useMemo, useState } from 'react'
import { FileText, Globe, X } from 'lucide-react'
import { isOpenClaw, isRemote } from '../shared/availability'
import { hash } from '../shared/identity'
import { uiText } from '../shared/localization'
import { sshPreviewTarget } from '../shared/ssh'
import { attachmentOf } from '../shared/messages'
import { previewLabel, recentPreviews, type PreviewSuggestion } from '../shared/previewSuggestions'
import type { Thread } from '../shared/types'
import { gatewayScope } from '../sessionReads'
import { get, openBrowser, showFile, toast, useHQ } from '../store'
import { Button } from './ui'

const store = 'hq.previewSuggestions.dismissed.v1'
/** Only opaque marks of the chat and its exact page are kept. */
export const previewMark = (scope: string, target: string) =>
  hash(scope + '\0' + target).toString(36) + '.' + hash(target + '\0' + scope).toString(36)
function dismissed(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(store) || '[]')
    return Array.isArray(list) ? list.filter((mark): mark is string => typeof mark === 'string') : []
  } catch {
    return []
  }
}
const scopeOf = (t: Pick<Thread, 'profile' | 'sid'>) =>
  JSON.stringify([gatewayScope(get().host, get().gatewayTabs?.id), t.profile, t.sid])

/** Up to four pages this chat's tools opened or made. Showing them reads nothing. */
export function usePreviews(t: Thread): PreviewSuggestion[] {
  const on = useHQ((s) => s.prefs.suggestPreviews !== false && !isOpenClaw(s.host))
  // This Mac's own addresses mean nothing to a page served on another computer, unless SSH carries it here.
  const reach = useHQ((s) => (!isRemote(s.host) ? 'here' : s.host?.sshPages ? 'ssh' : 'none'))
  const marks = useHQ((s) => s.previewMarks)
  const { rows, cwd, sid, profile } = t
  return useMemo(() => {
    if (!on || !sid || profile.startsWith('room:')) return []
    const found = recentPreviews(
      rows,
      cwd,
      reach === 'ssh' ? (url) => !!sshPreviewTarget(url) : reach === 'here',
    )
    if (!found.length) return found
    const hidden = new Set(marks ?? dismissed())
    const scope = scopeOf({ profile, sid })
    return found.filter(({ target }) => !hidden.has(previewMark(scope, target)))
  }, [on, reach, marks, rows, cwd, sid, profile])
}

export function PreviewRow({
  item,
  thread,
  chatKey,
}: {
  item: PreviewSuggestion
  thread: Thread
  chatKey: string
}) {
  const [busy, wait] = useState(false)
  const label = previewLabel(item)
  const Icon = item.kind === 'web' ? Globe : FileText
  async function open() {
    if (item.kind === 'html') return showFile(attachmentOf(item.target), undefined, chatKey)
    wait(true)
    await openBrowser(item.target).catch(toast)
    wait(false)
  }
  return (
    <div className="preview-suggestion">
      <button
        disabled={busy}
        title={item.target}
        aria-label={uiText('Preview %@').replace('%@', () => item.target)}
        onClick={() => void open()}
      >
        <Icon size={15} aria-hidden />
        <span className="ellipsis">{label}</span>
      </button>
      <Button
        plain
        icon={X}
        size={14}
        label={uiText('Dismiss preview for %@').replace('%@', () => label)}
        title={uiText('Dismiss Preview')}
        onClick={() => {
          const previewMarks = [
            ...new Set([...dismissed(), previewMark(scopeOf(thread), item.target)]),
          ].slice(-256)
          try {
            localStorage.setItem(store, JSON.stringify(previewMarks))
          } catch {
            /* It stays hidden until this window reloads. */
          }
          useHQ.setState({ previewMarks })
        }}
      />
    </div>
  )
}
