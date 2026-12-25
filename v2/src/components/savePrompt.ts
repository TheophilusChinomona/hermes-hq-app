import { BookmarkPlus } from 'lucide-react'
import { uiText } from '../shared/localization'
import { get, pref, toast } from '../store'
import type { Action } from './ui'

/** Keeps the reader's own words in Prompts, once. */
export function savePrompt(text: string): Action {
  const has = () => get().prefs.snippets.some((item) => item.text.trim() === text.trim())
  const saved = has()
  return {
    label: uiText(saved ? 'Saved to Prompts' : 'Save as Prompt'),
    icon: BookmarkPlus,
    disabled: saved,
    action: () => {
      if (has()) return
      const title = Array.from(text.trim().split(/\r?\n/, 1)[0]).slice(0, 64).join('')
      pref({
        snippets: [{ id: crypto.randomUUID(), title, text, updated: Date.now() }, ...get().prefs.snippets],
      })
      toast(uiText('Saved to Prompts'))
    },
  }
}
