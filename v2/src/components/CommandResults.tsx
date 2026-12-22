import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { Copy, SquareTerminal } from 'lucide-react'
import type { CommandEntry } from '../shared/hermesCommands'
import { Button, copy } from './ui'
import { MarkdownBody } from './Message'

const labels = {
  starting: 'Starting',
  waiting: 'Running',
  done: 'Finished',
  lost: 'Unconfirmed',
  failed: 'Failed',
}

// Local command output stays outside normal messages. It cannot become a
// reply target, enter an export or be folded into a later model submission.
export function CommandResults({ profile, sid }: { profile: string; sid: string }) {
  const [entries, show] = useState<CommandEntry[]>([])
  const [expanded, expand] = useState(false)
  const [error, fail] = useState(false)
  useEffect(() => {
    let version = 0
    const read = () => {
      const ticket = ++version
      window.hq.call('commandHistory', { profile, sid }).then(
        (rows) => {
          if (version === ticket) {
            show(rows)
            fail(false)
          }
        },
        () => {
          if (version === ticket) fail(true)
        },
      )
    }
    const off = window.hq.listen((event) => {
      if (
        (event.kind === 'commandHistory' && event.profile === profile) ||
        (event.kind === 'connection' && event.profile === profile && event.state === 'online')
      )
        read()
    })
    read()
    return () => {
      version++
      off()
    }
  }, [profile, sid])
  if (error) return <p role="status">{uiText("Unlock secure storage to see saved command results.")}</p>
  if (!entries.length) return null
  return (
    <section className="command-results" aria-label={uiText("Command results")}>
      {(expanded ? entries : entries.slice(0, 1)).map((entry, i) => (
        <details key={entry.id} open={i === 0}>
          <summary>
            <SquareTerminal size={15} />
            <strong className="ellipsis">{entry.command}</strong>
            <small role="status">{labels[entry.state]}</small>
          </summary>
          <div className="command-body">
            <Button
              plain
              icon={Copy}
              size={15}
              label={uiText("Copy command result")}
              onClick={() => void copy(entry.text)}
            />
            <div className="markdown" role={entry.state === 'failed' ? 'alert' : undefined}>
              <MarkdownBody text={entry.text} />
            </div>
          </div>
        </details>
      ))}
      {entries.length > 1 && (
        <button className="link" onClick={() => expand(!expanded)} aria-expanded={expanded}>
          {expanded ? 'Hide earlier results' : 'Earlier results (' + (entries.length - 1) + ')'}
        </button>
      )}
    </section>
  )
}
