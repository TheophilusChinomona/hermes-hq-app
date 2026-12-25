import type { ReactNode } from 'react'
import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert } from 'lucide-react'
import { uiText } from '../shared/localization'
import type { AlertKind } from '../shared/markdownAlerts'
import './folds.css'

const kinds = {
  // "Note" alone is translated as a written note.
  note: ['[!NOTE]', Info],
  tip: ['Tip', Lightbulb],
  important: ['Important', MessageSquareWarning],
  warning: ['Warning', TriangleAlert],
  caution: ['Caution', OctagonAlert],
} as const satisfies Record<AlertKind, unknown>

/** A quote, or one of GitHub's five boxes when its first line names one. */
export function MarkdownAlert({
  children,
  node,
}: {
  children?: ReactNode
  node?: { properties?: Record<string, unknown> }
}) {
  const kind = node?.properties?.dataAlert as AlertKind | undefined
  if (!kind || !Object.hasOwn(kinds, kind)) return <blockquote>{children}</blockquote>
  const [title, Icon] = kinds[kind]
  return (
    <blockquote className="markdown-alert" data-alert={kind}>
      <p className="alert-title">
        <Icon size={14} aria-hidden="true" />
        {uiText(title).replace('[!NOTE]', 'Note')}
      </p>
      {children}
    </blockquote>
  )
}
