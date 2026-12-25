import type { ReactNode } from 'react'
import type { Card } from '../shared/chatCards'
import { uiText } from '../shared/localization'
import { offerFacts } from '../shared/offerFacts'

function Terms({ rows }: { rows: string[] }) {
  return rows.map((row, i) => {
    const at = row.indexOf(' · ')
    return (
      <p key={i}>
        {at > 0 ? (
          <>
            <span className="offer-label">{row.slice(0, at)}</span>
            {row.slice(at)}
          </>
        ) : (
          row
        )}
      </p>
    )
  })
}
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="offer-part">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

/** A flight, stay or product laid out in full. `offers` are its other stores. */
export function OfferFacts({ card, place, offers }: { card: Card; place?: ReactNode; offers: ReactNode[] }) {
  const { legs, rules, why, caution, details } = offerFacts(card)
  return (
    <div className="offer-facts">
      {place}
      {!!legs.length && (
        <Part title={uiText('Itinerary')}>
          <ol>
            {legs.map((leg, i) => (
              <li key={i}>
                <p className="offer-leg">
                  <strong>{leg.route}</strong>
                  <span>{leg.duration}</span>
                </p>
                {leg.detail && <p className="offer-quiet">{leg.detail}</p>}
                {leg.layover && <p className="offer-layover">{leg.layover}</p>}
              </li>
            ))}
          </ol>
        </Part>
      )}
      {!!rules.length && (
        <Part title={uiText('Bags, Changes & Refunds')}>
          <Terms rows={rules} />
        </Part>
      )}
      {!!why.length && (
        <Part title={uiText('Why It Fits')}>
          {why.map((text, i) => (
            <p key={i}>{text}</p>
          ))}
        </Part>
      )}
      {!!caution.length && (
        <Part title={uiText('Things to Note')}>
          {caution.map((text, i) => (
            <p key={i} data-caution>
              {text}
            </p>
          ))}
        </Part>
      )}
      {!!offers.length && <Part title={uiText('Where to Buy')}>{offers}</Part>}
      {!!details.length && (
        <Part title={uiText('Details')}>
          <Terms rows={details} />
        </Part>
      )}
    </div>
  )
}
