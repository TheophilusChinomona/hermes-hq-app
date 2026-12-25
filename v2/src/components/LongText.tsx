import type { ReactNode } from 'react'
import { uiText } from '../shared/localization'
import { useFold } from './useFold'
import './folds.css'

/** The words you sent. Past ten lines they fold, with Show more under them. */
export function LongText({ text, show, children }: { text: string; show?: boolean; children: ReactNode }) {
  const { root, long, folded, toggle } = useFold<HTMLDivElement>(text, (_, line) => line * 10 + 2, {
    show,
    // Even the narrowest bubble shows this much in ten lines.
    short: text.length < 200 && text.split('\n', 10).length < 10,
  })
  return (
    <>
      <div ref={root} className={folded ? 'user-content folded' : 'user-content'}>
        {children}
      </div>
      {long && (
        <button type="button" className="text-toggle" aria-expanded={!folded} onClick={toggle}>
          {folded ? uiText('Show more') : uiText('Show less')}
        </button>
      )}
    </>
  )
}
