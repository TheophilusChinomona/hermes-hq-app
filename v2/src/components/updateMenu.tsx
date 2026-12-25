import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Copy, Share, Volume2, VolumeX } from 'lucide-react'
import { uiText } from '../shared/localization'
import { updateWords } from '../shared/updateWords'
import type { Message } from '../shared/types'
import { shareText, toast, useHQ } from '../store'
import { speak, stopSpeaking } from '../voice'
import { linkMenu } from './linkMenu'
import { copy, Menu, type Action, type MenuPoint } from './ui'

/** The menu of a folded background result: the same words to copy, hear or share, open or closed. */
export function useUpdateMenu(m: Message, profile: string, key: string) {
  const [at, show] = useState<MenuPoint & { link?: Action[]; excerpt?: string }>()
  const [playing, play] = useState(false)
  const canShare = useHQ((s) => s.host?.platform === 'darwin' || typeof navigator.share === 'function')
  // A summary of earlier turns is there to read, not to pass on.
  const text = m.protectedTurn && !m.update ? '' : updateWords(m)
  const read = () => {
    if (playing) {
      stopSpeaking()
      return play(false)
    }
    play(true)
    void speak(text, profile)
      .catch(toast)
      .finally(() => play(false))
  }
  const items: Action[] = [
    ...(at?.excerpt
      ? [{ label: uiText('Copy selection'), icon: Copy, action: () => void copy(at.excerpt!) }]
      : []),
    { label: uiText('Copy'), icon: Copy, action: () => void copy(text) },
    {
      label: playing ? uiText('Stop reading') : uiText('Read aloud'),
      icon: playing ? VolumeX : Volume2,
      action: read,
    },
    ...(canShare
      ? [{ label: uiText('Share…'), icon: Share, action: () => void shareText(text).catch(toast) }]
      : []),
  ]
  const open = (target: EventTarget | null, point: MenuPoint) => {
    if (!text) return false
    const selection = window.getSelection()
    const body = target instanceof Element ? target.closest('.chat-update > .markdown') : null
    const excerpt =
      selection &&
      body?.contains(selection.anchorNode) &&
      body.contains(selection.focusNode) &&
      selection.toString().trim()
        ? selection.toString()
        : undefined
    show({ ...point, excerpt, link: linkMenu(target, key) })
    return true
  }
  return {
    row: {
      'data-keep-history': at || playing ? '' : undefined,
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        if (event.defaultPrevented || !open(event.target, { x: event.clientX, y: event.clientY })) return
        event.preventDefault()
        event.stopPropagation()
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (
          event.defaultPrevented ||
          (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))
        )
          return
        const box = (event.target as Element).getBoundingClientRect()
        if (open(event.target, { x: box.left, y: box.bottom + 6 })) event.preventDefault()
      },
    },
    node: at && <Menu at={at} close={() => show(undefined)} items={at.link ?? items} />,
  }
}
