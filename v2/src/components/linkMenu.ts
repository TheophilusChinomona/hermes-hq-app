import { AppWindow, Copy, ExternalLink, FileSearch, Image, Share } from 'lucide-react'
import { copyImage } from '../copyImage'
import { uiText } from '../shared/localization'
import { linkTarget } from '../shared/linkTarget'
import { attachmentOf } from '../shared/messages'
import { get, openBrowser, openWebLink, shareText, showFile, toast, openOutside } from '../store'
import { pinAction } from './ArtifactPins'
import { follow, newTransfer } from '../transfers'
import { inspectAttachment } from './inspectAttachment'
import { releasePreview } from './MediaPlayer'
import { copy, menuGroups, type Action } from './ui'

// Sharing a path hands over the file itself, read through the same checks as opening it.
async function shareFile(path: string, key: string) {
  const { profile, sid } = get().threads[key] ?? {}
  if (profile) await shareAttachment(attachmentOf(path), undefined, { profile, sid })
}
export async function shareAttachment(...[file, pin, chat]: Parameters<typeof inspectAttachment>) {
  await follow(
    newTransfer(),
    async (transfer, next) => {
      const opened = await inspectAttachment(file, pin, chat, transfer)
      try {
        next()
        if (!opened.sourceId) throw Error(uiText('This file can’t be shared. Copy its path instead.'))
        await window.hq.call('fileExport', { token: opened.sourceId, share: true, transfer })
      } finally {
        releasePreview(opened)
      }
    },
    file.name,
  )
}

// The link, path or picture under the pointer gets its own menu. Anywhere else
// in the bubble keeps the message menu.
export function linkMenu(target: EventTarget | null, key: string): Action[] | undefined {
  if (!(target instanceof Element)) return
  const element = target.closest<HTMLElement>('a[href],[data-link]')
  const selection = window.getSelection()
  // Selected words keep their own menu, even when they include a link.
  if (selection && !selection.isCollapsed && selection.containsNode(target, true)) return
  const link = linkTarget(element?.dataset.link ?? element?.getAttribute('href'))
  const picture = target.closest('.photo-tile')?.querySelector('img')
  const image: Action[] = picture
    ? [{ label: uiText('Copy Image'), icon: Image, action: () => void copyImage(picture) }]
    : []
  if (!link) return image.length ? image : undefined
  const { value } = link
  // A room file is read through its room, which a bare path cannot name.
  const share: Action[] =
    get().host?.platform === 'darwin' &&
    (link.kind === 'web' || !get().threads[key]?.profile.startsWith('room:'))
      ? [
          {
            label: uiText('Share…'),
            icon: Share,
            action: () => void (link.kind === 'web' ? shareText(value) : shareFile(value, key)).catch(toast),
          },
        ]
      : []
  if (link.kind === 'web')
    return menuGroups(
      [
        { label: uiText('Open Link'), detail: value, icon: ExternalLink, action: () => openWebLink(value) },
        {
          label: uiText('Open in HQ Browser'),
          icon: AppWindow,
          action: () => void openBrowser(value).catch(toast),
        },
        {
          label: uiText('Open in Your Browser'),
          icon: ExternalLink,
          action: () => openOutside(value),
        },
      ],
      [{ label: uiText('Copy Link'), icon: Copy, action: () => void copy(value) }, ...share],
      pinAction(key, value, true),
    )
  const file = attachmentOf(value)
  const click = element?.closest<HTMLElement>('.file-chip,.photo-tile')
  return menuGroups(
    [
      {
        label: uiText('Open'),
        detail: value,
        icon: FileSearch,
        // A chip already knows its file: its own button opens it with its neighbours.
        action: () => {
          const button = click?.matches('button') ? click : click?.querySelector('button')
          if (button?.isConnected) button.click()
          else showFile(file, undefined, key)
        },
      },
    ],
    image,
    [{ label: uiText('Copy Path'), icon: Copy, action: () => void copy(value) }, ...share],
    pinAction(key, value),
  )
}
