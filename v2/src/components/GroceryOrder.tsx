import { ChevronDown, Minus, Plus } from 'lucide-react'
import { uiText } from '../shared/localization'
import { isEstimate, maxQuantity, type Grocery } from '../shared/groceryOrder'
import { record } from '../shared/identity'
import { word, type Card } from '../shared/chatCards'

export type Quantities = Record<number, number>

export function GroceryOrder({ card, grocery, changes, change, editable }: {
  card: Card
  grocery: Grocery
  changes: Quantities
  change: (next: Quantities) => void
  editable: boolean
}) {
  const a = card.data
  const ship = record(a.ship_to ?? a.shipTo)
  const changed = Object.keys(changes).length > 0
  // Removing the last item is a cancellation, which has its own button.
  const left = grocery.count - Object.values(changes).filter((n) => !n).length
  function set(index: number, was: number, next: number) {
    const { [index]: _old, ...rest } = changes
    change(next === was ? rest : { ...rest, [index]: next })
  }
  const facts = [
    ['Pickup', word(a, 'pickup')],
    ['Deliver to', [word(ship, 'name'), word(ship, 'address')].filter(Boolean).join(' · ')],
    ['Arrives', word(a, 'arrives')],
    ['Pay with', word(a, 'pay_with', 'payWith')],
  ].filter(([, value]) => value)
  return (
    <div className="grocery">
      {grocery.groups.map((group, at) => {
        const lines = (
          <ul>
            {group.lines.map((line) => {
              const qty = changes[line.index] ?? line.qty
              return (
                <li key={line.index} data-removed={!qty || undefined}>
                  <span className="grocery-name">
                    <span>{line.title}</span>
                    {line.detail && <small>{line.detail}</small>}
                    {line.backup && <small className="grocery-backup">{uiText('Backup: %@').replace('%@', () => line.backup)}</small>}
                    {qty !== line.qty && <small>{qty ? uiText('Was %@').replace('%@', String(line.qty)) : uiText('Will be removed')}</small>}
                  </span>
                  {editable ? (
                    <span className="grocery-quantity" role="group" aria-label={'Quantity of ' + line.title}>
                      <button
                        type="button"
                        aria-label={(qty === 1 ? 'Remove ' : 'One less ') + line.title}
                        disabled={!qty || (qty === 1 && left < 2)}
                        onClick={() => set(line.index, line.qty, qty - 1)}
                      >
                        <Minus size={14} />
                      </button>
                      <output aria-live="polite">{qty}</output>
                      <button
                        type="button"
                        aria-label={'One more ' + line.title}
                        disabled={qty >= Math.max(maxQuantity, line.qty)}
                        onClick={() => set(line.index, line.qty, qty + 1)}
                      >
                        <Plus size={14} />
                      </button>
                    </span>
                  ) : (
                    qty !== 1 && <span className="grocery-count">× {qty}</span>
                  )}
                  <span className="grocery-price">{qty === line.qty ? line.price : ''}</span>
                </li>
              )
            })}
          </ul>
        )
        return group.name ? (
          <details key={group.name} open={at === 0 || undefined}>
            <summary>
              <span className="grocery-name">
                <strong>{group.name}</strong>
                <small>
                  {group.lines.length} {group.lines.length === 1 ? 'item' : 'items'}
                  {group.lines.some((line) => changes[line.index] != null) && ' · Changed'}
                </small>
              </span>
              <span className="grocery-price">{group.lines.some((line) => changes[line.index] != null) ? '' : group.subtotal}</span>
              <ChevronDown size={14} />
            </summary>
            {lines}
          </details>
        ) : (
          <div key="items">{lines}</div>
        )
      })}
      {grocery.charges.length > 0 && (
        <dl className="grocery-charges">
          {grocery.charges.map((charge, i) => (
            <div key={i}>
              <dt>{charge.label}</dt>
              <dd>{charge.amount}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="grocery-total">
        <strong>{changed ? uiText('Total before changes') : isEstimate(card) ? uiText('Estimated total') : uiText('Total')}</strong>
        <strong className="grocery-price">{card.amount}</strong>
      </div>
      {changed && <small role="status">{uiText('Your Bot will get a new total from the store.')}</small>}
      {card.totalMismatch && (
        <small role="alert">{uiText('The prices and charges don’t match the total. Ask for a corrected order.')}</small>
      )}
      <dl className="grocery-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {card.note && <small>{card.note}</small>}
    </div>
  )
}
