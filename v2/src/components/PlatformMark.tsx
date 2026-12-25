import { Clock, Globe, Link, MessageCircle, Zap } from 'lucide-react'
import type { CSSProperties } from 'react'
import { sourceMark, sourceName } from '../shared/chatSource'

const files = import.meta.glob<string>('../../assets/platforms/*.svg', {
  eager: true,
  import: 'default',
  query: '?no-inline',
})
const symbols = { message: MessageCircle, link: Link, globe: Globe, bolt: Zap, clock: Clock }

/** The mark of the app a chat came from. `named` says the app's name where no text beside it does. */
export function PlatformMark({
  source,
  size = 16,
  named,
}: {
  source: string
  size?: number
  named?: boolean
}) {
  const mark = sourceMark(source),
    glyph = Math.round(size * 0.62)
  const Symbol = 'symbol' in mark ? symbols[mark.symbol] : undefined
  const file = 'brand' in mark ? files[`../../assets/platforms/${mark.brand}.svg`] : undefined
  return (
    <span
      className="platform-mark"
      title={named ? sourceName(source) : undefined}
      {...(named ? { role: 'img', 'aria-label': sourceName(source) } : { 'aria-hidden': true })}
      style={
        {
          '--mark': mark.color,
          width: size,
          height: size,
          borderRadius: size / 4,
          fontSize: size * 0.6,
        } as CSSProperties
      }
    >
      {Symbol ? (
        <Symbol size={glyph} strokeWidth={2.5} aria-hidden="true" />
      ) : file ? (
        <i style={{ width: glyph, height: glyph, maskImage: `url("${file}")` }} />
      ) : (
        'letter' in mark && mark.letter
      )}
    </span>
  )
}
