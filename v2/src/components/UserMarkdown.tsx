import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { linkTarget } from '../shared/linkTarget'
import { escapeBlocks, hasMarkup } from '../shared/userMarkdown'
import { remarkAlerts } from '../shared/markdownAlerts'
import { openWebLink } from '../store'
import { MarkdownAlert } from './MarkdownAlert'
import { codeBlock } from './Message'

const plugins = [remarkGfm, remarkAlerts]
const parts: Components = {
  a: ({ href, children }) => {
    const link = linkTarget(href)
    if (link?.kind !== 'web') return <>{children}</>
    return (
      <a
        href={link.value}
        onClick={(event) => {
          event.preventDefault()
          openWebLink(link.value)
        }}
      >
        {children}
      </a>
    )
  },
  // A picture typed as Markdown is never fetched.
  img: ({ src, alt }) => <>{'![' + (alt ?? '') + '](' + (typeof src === 'string' ? src : '') + ')'}</>,
  // The line break itself is already in the text.
  br: () => null,
  blockquote: MarkdownAlert,
  pre: ({ children }) => codeBlock(children).source,
}

/** The words you typed, with the formatting inside a line and fenced code drawn. */
export const UserMarkdown = memo(function UserMarkdown({ text }: { text: string }) {
  if (!hasMarkup(text)) return <>{text}</>
  return (
    <div className="typed-markdown">
      <Markdown remarkPlugins={plugins} components={parts} urlTransform={(url) => url}>
        {escapeBlocks(text)}
      </Markdown>
    </div>
  )
})
