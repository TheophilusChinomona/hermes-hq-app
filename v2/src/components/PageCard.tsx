import { ArrowDown } from 'lucide-react'
import { usePageTitle } from '../pageTitles'
import { uiText } from '../shared/localization'
import { updatedBelow } from '../shared/pageOrder'
import type { Attachment } from '../shared/types'
import { useHQ } from '../store'

/** A later reply hands this page over again, so this card folds to its caption. */
export function useFoldedPage(file: Attachment, chatKey?: string, message?: string) {
  return useHQ((s) => {
    const rows =
      message && chatKey && file.path && file.mime === 'text/html' ? s.threads[chatKey]?.rows : undefined
    return !!rows && updatedBelow(rows, message!, file.path!)
  })
}

/** The page's own title over its file. The file's name stands alone until someone opens the page. */
export function PageCaption({
  file,
  chatKey,
  folded,
  building,
}: {
  file: Attachment
  chatKey?: string
  folded?: boolean
  building?: boolean
}) {
  const title = usePageTitle(
    useHQ((s) => (chatKey ? s.threads[chatKey]?.profile : undefined)),
    file.path,
  )
  const named = !!title && title.toLowerCase() !== file.name.toLowerCase()
  const kind = folded
    ? uiText('Updated below')
    : building
      ? uiText('Building page…')
      : uiText('Interactive page')
  return (
    <>
      <span>
        <strong>{named ? title : file.name}</strong>
        <small className="ellipsis">{named && !folded ? kind + ' · ' + file.name : kind}</small>
      </span>
      {folded && <ArrowDown size={14} aria-hidden />}
    </>
  )
}
