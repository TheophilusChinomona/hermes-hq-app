import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cardPhotos } from '../shared/cardPhotos'
import type { Card } from '../shared/chatCards'
import { uiText } from '../shared/localization'
import { offerHeader, offerRow, offersShown } from '../shared/offerFacts'
import { PhotoTile } from './CardPhotos'
import { Dialog } from './ui'

/** Offers as a short list. Each one opens a page with everything about it and its buttons. */
export function OfferList({
  cards,
  status,
  page,
}: {
  cards: Card[]
  status: (index: number) => string | undefined
  page: (index: number) => ReactNode
}) {
  const [all, expand] = useState(false)
  const [open, show] = useState<number>()
  const { title, note, relaxed } = offerHeader(cards)
  const shown = offersShown(cards[0].kind, cards.length)
  const more = cards.length - shown
  return (
    <div className="offer-list" data-keep-history={open !== undefined || all || undefined}>
      {title && <strong className="offer-trip">{title}</strong>}
      {note && <p className="offer-quiet">{note}</p>}
      {relaxed && (
        <p className="offer-relaxed">{uiText('No exact match. Dropped: %@').replace('%@', () => relaxed)}</p>
      )}
      <ul>
        {cards.slice(0, all ? undefined : shown).map((card, i) => {
          const row = offerRow(card, cards)
          const state = status(i)
          const { urls, pages } = cardPhotos(card)
          return (
            <li key={i}>
              <button type="button" className="offer-row" aria-haspopup="dialog" onClick={() => show(i)}>
                {card.kind !== 'flight' && (
                  <PhotoTile urls={urls} pages={pages} hotel={card.kind === 'hotel'} />
                )}
                <span className="offer-words">
                  <strong>{row.title}</strong>
                  {row.detail && <span>{row.detail}</span>}
                  {card.kind === 'flight' && (
                    <small>{row.extra || uiText('Click for bags, changes & refund rules')}</small>
                  )}
                </span>
                <span className="offer-price">
                  <span>
                    {row.was && <s>{row.was}</s>} <strong>{row.price}</strong>
                  </span>
                  {state ? (
                    <small>{state}</small>
                  ) : row.badge ? (
                    <small className="offer-badge">{row.badge}</small>
                  ) : null}
                </span>
                <ChevronRight size={15} aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
      {more > 0 && (
        <button type="button" className="result-link" aria-expanded={all} onClick={() => expand(!all)}>
          {all ? uiText('Show Less') : uiText('%d more').replace('%d', String(more))}
        </button>
      )}
      {open !== undefined && cards[open] && (
        <Dialog header label={cards[open].title} className="offer-page" onClose={() => show(undefined)}>
          <div className="dialog-body">{page(open)}</div>
        </Dialog>
      )}
    </div>
  )
}
