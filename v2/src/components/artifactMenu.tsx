import { useState, type MouseEvent } from 'react'
import {
  Copy,
  Download,
  FileSearch,
  MessagesSquare,
  Pin,
  PinOff,
  RotateCcw,
  Share,
  Trash2,
} from 'lucide-react'
import type { ArtifactSource } from '../shared/artifacts'
import { isOpenClaw } from '../shared/availability'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import type { TileBoard } from '../shared/tiles'
import type { Attachment } from '../shared/types'
import { get, pref, selectBot, shareText, toast } from '../store'
import { canPinArtifact, pinArtifact, pinnedArtifact, unpinArtifact } from './ArtifactPins'
import { follow, newTransfer } from '../transfers'
import { checkGone } from '../artifactGone'
import { inspectAttachment } from './inspectAttachment'
import { releasePreview } from './MediaPlayer'
import { copy, Dialog, Menu, menuGroups, Spinner, type Action, type MenuPoint } from './ui'

export type ArtifactTarget = {
  file: Attachment
  profile: string
  sid: string
  title?: string
  identity: string
  sources: ArtifactSource[]
  open: () => void
  /** The file as the viewer reads it, bound to its chat. */
  resolve: () => Promise<Attachment | undefined>
  /** It couldn’t be found the last time it was opened. Opening it looks again. */
  gone?: boolean
}

// The same checks as opening the file. Main keeps the bytes and the destination.
async function send(target: ArtifactTarget, share: boolean) {
  const file = await target.resolve()
  if (!file) return
  await follow(
    newTransfer(),
    async (transfer, next) => {
      const opened = await inspectAttachment(
        file,
        undefined,
        { profile: target.profile, sid: target.sid },
        transfer,
      ).catch((error) => {
        if (file.path && !file.roomFile)
          void checkGone(
            target.identity,
            file.indexed ?? { profile: target.profile, sid: target.sid, path: file.path },
          )
        throw error
      })
      try {
        next()
        if (!opened.sourceId) throw Error(uiText('This file can’t be shared. Copy its path instead.'))
        if ((await window.hq.call('fileExport', { token: opened.sourceId, share, transfer })) && !share)
          toast(uiText('Saved a copy.'))
      } finally {
        releasePreview(opened)
      }
    },
    file.name,
  )
}

async function hide({ identity }: ArtifactTarget) {
  const pin = await pinnedArtifact(identity)
  if (pin && get().host?.readOnly)
    throw Error(uiText('Turn off read-only mode before removing a shared pin.'))
  if (pin) await unpinArtifact(pin)
  const rest = get().prefs.hiddenArtifacts.filter((id) => id !== identity)
  pref({ hiddenArtifacts: [...rest, identity].slice(-5000) })
}

export function artifactActions(
  target: ArtifactTarget,
  board: TileBoard | undefined,
  remove: () => void,
): Action[] {
  const { file, profile, sid, title, sources, identity } = target
  const { host, prefs } = get()
  const link = file.mime === 'text/uri-list'
  const folder = file.mime === 'inode/directory'
  const away = !!file.missing || !!file.cached
  const gone = away || !!target.gone
  const act = (run: () => unknown) => () => void Promise.resolve().then(run).catch(toast)
  const chats = file.roomFile ? [] : sources.filter((s) => s.sid)
  const chat: Action[] = !chats.length
    ? []
    : [
        {
          label: uiText('Show in Chat'),
          icon: MessagesSquare,
          ...(chats.length === 1
            ? { action: act(() => selectBot(profile, chats[0].sid)) }
            : {
                sub: chats
                  .slice(0, 20)
                  .map((s) => ({ label: s.title, action: act(() => selectBot(profile, s.sid)) })),
              }),
        },
      ]
  const pinned = board?.pins.find((p) => p.profile === profile && p.value === file.path)
  return menuGroups(
    [
      ...(away ? [] : [{ label: uiText('Open'), icon: FileSearch, action: target.open }]),
      ...chat,
      ...(gone || folder || host?.platform !== 'darwin'
        ? []
        : [
            {
              label: uiText('Share…'),
              icon: Share,
              action: act(() => (link ? shareText(file.path!) : send(target, true))),
            },
          ]),
      ...(gone || folder || link
        ? []
        : [{ label: uiText('Save As…'), icon: Download, action: act(() => send(target, false)) }]),
      ...(file.path
        ? [
            {
              label: link ? uiText('Copy Link') : uiText('Copy Path'),
              icon: Copy,
              action: () => void copy(file.path!),
            },
          ]
        : []),
    ],
    !board || gone || !canPinArtifact(file, profile)
      ? []
      : [
          pinned
            ? {
                label: uiText('Unpin'),
                icon: PinOff,
                action: act(async () => {
                  await unpinArtifact(pinned)
                  toast(uiText('Unpinned'))
                }),
              }
            : {
                label: uiText('Pin as Tile'),
                icon: Pin,
                action: act(async () => {
                  await pinArtifact({ profile, value: file.path!, link, sid, title })
                  toast(uiText('Pinned as a Tile'))
                }),
              },
        ],
    isOpenClaw(host)
      ? []
      : [
          prefs.hiddenArtifacts.includes(identity)
            ? {
                label: uiText('Restore in Files'),
                icon: RotateCcw,
                action: () =>
                  pref({ hiddenArtifacts: get().prefs.hiddenArtifacts.filter((id) => id !== identity) }),
              }
            : { label: uiText('Remove'), icon: Trash2, danger: true, action: remove },
        ],
  )
}

/** One right-click menu for every row, picture and pin in Files. */
export function useArtifactMenu(board: TileBoard | undefined) {
  const [menu, show] = useState<{ at: MenuPoint; target: ArtifactTarget }>()
  const [asking, ask] = useState<ArtifactTarget>()
  const [busy, wait] = useState(false)
  const [issue, fail] = useState('')
  async function remove() {
    if (!asking || busy) return
    wait(true)
    fail('')
    try {
      await hide(asking)
      ask(undefined)
      toast(uiText('Removed'))
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return {
    show: (event: MouseEvent<HTMLElement>, target: ArtifactTarget) => {
      event.preventDefault()
      event.stopPropagation()
      show({ at: { x: event.clientX, y: event.clientY }, target })
    },
    node: (
      <>
        {menu && (
          <Menu
            at={menu.at}
            close={() => show(undefined)}
            items={artifactActions(menu.target, board, () => {
              fail('')
              ask(menu.target)
            })}
          />
        )}
        {asking && (
          <Dialog
            label={uiText('Remove “%@”?').replace('%@', asking.file.name)}
            header
            onClose={() => {
              if (!busy) ask(undefined)
            }}
            footer={
              <>
                <button className="secondary" disabled={busy} onClick={() => ask(undefined)}>
                  {uiText('Cancel')}
                </button>
                <button className="primary danger" disabled={busy} onClick={() => void remove()}>
                  {busy && <Spinner />}
                  {uiText('Remove Artifact')}
                </button>
              </>
            }
          >
            <div className="dialog-body">
              <p>
                {uiText(
                  'It’s removed from Files and Tiles for every chat that names it. The file or link itself isn’t deleted. You can bring it back from Hidden files.',
                )}
              </p>
              {issue && <p role="alert">{issue}</p>}
            </div>
          </Dialog>
        )}
      </>
    ),
  }
}
