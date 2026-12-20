import { findAndReplace } from 'mdast-util-find-and-replace'
import type { Root } from 'mdast'

// Match the native stored-ID bounds. Never take a valid-looking prefix of a
// longer ID, path or query, or reinterpret a word inside an existing URL.
const target = '(?:([A-Za-z0-9_-]{1,160})/)?([A-Za-z0-9_-]{1,160})'
const exact = new RegExp('^' + target + '$')
const bare = new RegExp(String.raw`(?<![^\s(\[{"'“‘])@session:${target}(?=[.,;:!?)\]}"'”’]*(?:\s|$))`, 'g')

export function sessionReference(href: string) {
  let value: string
  if (href.startsWith('#session/')) {
    try {
      value = decodeURIComponent(href.slice('#session/'.length))
    } catch {
      return
    }
  } else if (href.startsWith('@session:')) value = href.slice('@session:'.length)
  else return
  const match = exact.exec(value)
  // Keys beginning with draft- are local composer slots, never resumable chats.
  if (!match || match[2].startsWith('draft-')) return
  return { profile: match[1], sid: match[2], href: '#session/' + value }
}

// Work on Markdown text nodes so code, existing links and their labels stay intact.
export function remarkSessionReferences() {
  return (tree: Root) => {
    findAndReplace(
      tree,
      [
        bare,
        (token: string) => {
          const ref = sessionReference(token)
          if (!ref) return false
          return {
            type: 'link',
            url: ref.href,
            title: token,
            children: [{ type: 'text', value: ref.profile ? 'Open chat · @' + ref.profile : 'Open chat' }],
          }
        },
      ],
      { ignore: ['link', 'linkReference'] },
    )
  }
}
