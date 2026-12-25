import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { uiText } from '../shared/localization'
import { toast } from '../store'
import { showTaskFile } from '../taskThread'
import { MarkdownBody } from './Message'

/** A job's instructions or saved output, with its formatting drawn. A file it names opens from that Bot. */
export function JobText({
  text,
  profile,
  label,
  fold,
}: {
  text: string
  profile: string
  label: string
  /** Shows the start first, with a button for the rest. */
  fold?: boolean
}) {
  const page = useRef<HTMLDivElement>(null)
  const [open, unfold] = useState(!fold)
  const [long, measure] = useState(false)
  useLayoutEffect(() => {
    const element = page.current
    if (!element || !fold) return
    const read = () => {
      if (!open) measure(element.scrollHeight > element.clientHeight + 1)
    }
    read()
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text, open, fold])
  function follow(event: MouseEvent<HTMLElement>) {
    const path = (event.target as Element).closest('a[href]')?.getAttribute('href') || ''
    if (!/^(?:file:\/\/|sandbox:)?~?\//.test(path)) return
    event.preventDefault()
    event.stopPropagation()
    try {
      showTaskFile(decodeURIComponent(path.replace(/^(?:file:\/\/|sandbox:)/, '')), {
        who: 'bot',
        bot: profile,
      })
    } catch {
      toast(uiText('Invalid file path'))
    }
  }
  return (
    <div className="job-text">
      <div
        ref={page}
        role="region"
        aria-label={label}
        tabIndex={0}
        className={'markdown' + (open ? '' : long ? ' folded' : ' short')}
        onClickCapture={follow}
      >
        <MarkdownBody text={text} />
      </div>
      {fold && (long || open) && (
        <button
          type="button"
          aria-expanded={open}
          aria-label={(open ? uiText('Less') : uiText('More')) + ' · ' + label}
          onClick={() => unfold(!open)}
        >
          {open ? uiText('Less') : uiText('More')}{' '}
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      )}
    </div>
  )
}
