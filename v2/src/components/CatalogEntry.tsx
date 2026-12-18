import { Brand } from './Brand'

export function CatalogEntry({
  slug,
  name,
  detail,
  skill,
  action,
}: {
  slug: string
  name: string
  detail: string
  skill?: boolean
  action?: () => void
}) {
  const Element = action ? 'button' : 'div'
  return (
    <Element className="row app-name" data-app={slug} onClick={action}>
      <Brand slug={slug} skill={skill} />
      <span>
        <strong className="ellipsis">{name}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </Element>
  )
}
