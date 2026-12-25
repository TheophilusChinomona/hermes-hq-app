import { BookOpenText, Volume2 } from 'lucide-react'
import { uiText } from '../shared/localization'
import { get, toast } from '../store'
import { speak } from '../voice'
import type { Action } from './ui'

const brief = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 24 ? line.slice(0, 23).trimEnd() + '…' : line
}
/** The Mac's own Look Up panel for the words you selected. */
export function lookUp(excerpt: string): Action[] {
  const words = excerpt.trim()
  return words && get().host?.platform === 'darwin'
    ? [
        {
          label: uiText('Look Up “%@”').replace('%@', () => brief(words)),
          icon: BookOpenText,
          // The panel points at the selection, so it opens once the menu is out of the way.
          action: () => void setTimeout(() => void window.hq.call('lookUp', undefined).catch(toast), 60),
        },
      ]
    : []
}
export function selectionWords(excerpt: string, profile: string): Action[] {
  const words = excerpt.trim()
  if (!words) return []
  return [
    ...lookUp(words),
    {
      label: uiText('Read selection aloud'),
      icon: Volume2,
      action: () => void speak(words, profile).catch(toast),
    },
  ]
}
