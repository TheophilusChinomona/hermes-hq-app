import { createContext, memo, useContext, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Copy } from 'lucide-react'
import { uiText } from '../shared/localization'
import { useColoredCode } from './codeGrammars'
import { copy } from './ui'
import { useFold } from './useFold'
import './folds.css'

// The fold starts at 120 points, as on iPhone.
const clamp = 120
/** Code still being written stays open, so it never jumps while it grows. */
export const WritingContext = createContext(false)
export const CodeBlock = memo(function CodeBlock({ text, language }: { text: string; language: string }) {
  const [copied, mark] = useState(false)
  const writing = useContext(WritingContext)
  const html = useColoredCode(text, language)
  const { root, long, folded, hidden, toggle } = useFold<HTMLPreElement>(text, () => clamp, {
    short: writing || text.split('\n', 4).length < 4,
  })
  return (
    <div className="code-block">
      <div>
        <span>{language || uiText('Code')}</span>
        <button
          onClick={() => {
            void copy(text)
            mark(true)
            setTimeout(() => mark(false), 1600)
          }}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? uiText('Copied') : uiText('Copy')}
        </button>
      </div>
      <pre ref={root} className={folded ? 'folded' : long ? 'unfolded' : undefined}>
        {html ? <code dangerouslySetInnerHTML={{ __html: html }} /> : <code>{text}</code>}
      </pre>
      {long && (
        <button type="button" className="code-toggle" aria-expanded={!folded} onClick={toggle}>
          {!folded
            ? uiText('Show less code')
            : hidden === 1
              ? uiText('Show 1 more line')
              : uiText('Show %d more lines').replace('%d', String(hidden))}
          {folded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
      )}
    </div>
  )
})
