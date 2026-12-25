import { pagePreview, type groupArtifacts } from './artifacts'
import { isPicture } from './pictures'
import type { Attachment } from './types'

export type Artifact = ReturnType<typeof groupArtifacts>[number]
export const isLink = (file: Attachment) => file.mime === 'text/uri-list'
export const isPage = (file: Attachment) => !isLink(file) && !!file.path && pagePreview(file.path)

/** Newest pages and pictures first, then other files and links. What is on Tiles shows once, under On Tiles. */
export function botArtifacts(items: Artifact[], tiles: ReadonlySet<string>, hidden: ReadonlySet<string>) {
  const shown = items.filter((item) => !hidden.has(item.identity))
  const rest = shown.filter((item) => !tiles.has(item.identity))
  const visual = ({ file }: Artifact) => isPage(file) || (!isLink(file) && isPicture(file))
  return {
    count: shown.length,
    visual: rest.filter(visual).slice(0, 9),
    others: rest.filter((item) => !visual(item)).slice(0, 5),
  }
}
