import { useEffect, useMemo, useState } from 'react'
import { Check, Search, SquarePen } from 'lucide-react'
import { uiText } from '../shared/localization'
import type { ShareChat } from '../shared/macShare'
import {
  matchShares,
  shareDirectory,
  shareGroups,
  shareOwnerKey,
  type SharePlace,
} from '../shared/shareDirectory'
import { listTime } from '../shared/listTime'
import { lockedSession } from '../sessionChanges'
import { sessionMarks } from '../sessionMetadata'
import type { Bot } from '../shared/types'
import { useHQ } from '../store'
import { Face } from './Face'
import { Row, Section } from './ui'

/** Leaves out what this Mac archived or is changing, and marks what it pinned. */
export function shareableChats(profile: string, rows: ShareChat[] = []) {
  const marks = sessionMarks(profile)
  return rows
    .filter((row) => !marks[row.sid]?.archived && !lockedSession(profile, row.sid))
    .map((row) => ({ ...row, ...(marks[row.sid]?.pinned && { pinned: true }) }))
}
/** Every Bot's recent chats for the list, a few Bots at a time. A Bot that can't answer keeps its own chat. */
export function useShareChats(ticket: string, bots: Bot[], ready: boolean) {
  const [chats, add] = useState<ReadonlyMap<string, ShareChat[]>>(new Map())
  const [loading, wait] = useState(ready)
  const roster = JSON.stringify(bots.map((bot) => bot.id))
  useEffect(() => {
    add(new Map())
    const queue: string[] = ready ? JSON.parse(roster) : []
    wait(queue.length > 0)
    let active = true
    // Two updates at most, so a row never slides away from under the pointer again and again.
    const found = new Map<string, ShareChat[]>()
    const show = () => {
      if (active && found.size) add(new Map(found))
    }
    const timer = setTimeout(show, 700)
    // Right after a window opens, the gateway may not list its Bots yet. Those are asked once more.
    const again: string[] = []
    const work = async (last = false) => {
      for (let profile; active && (profile = queue.shift());) {
        const id = profile
        const rows = await window.hq.call('macShare', { action: 'recent', ticket, profile: id }).then(
          (r) => r.chats,
          () => undefined,
        )
        if (!rows && !last) again.push(id)
        if (rows?.length) found.set(id, shareableChats(id, rows))
      }
    }
    const pass = (last = false) => Promise.all([work(last), work(last), work(last), work(last)])
    void pass()
      .then(async () => {
        if (!active || !again.length) return
        show()
        await new Promise((resolve) => setTimeout(resolve, 1500))
        queue.push(...again)
        await pass(true)
      })
      .then(() => {
        clearTimeout(timer)
        show()
        if (active) wait(false)
      })
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [ticket, roster, ready])
  return { chats, loading }
}

export function ShareDestinations({
  bots,
  chats,
  loading,
  selected,
  disabled,
  choose,
}: {
  bots: Bot[]
  chats: ReadonlyMap<string, ShareChat[]>
  loading: boolean
  selected?: string
  disabled: boolean
  choose: (place: SharePlace) => void
}) {
  const [query, search] = useState('')
  const seen = useHQ((s) => s.prefs.language)
  const places = useMemo(
    () =>
      shareDirectory(
        bots.map((bot) => ({ profile: bot.id, name: bot.name, pinned: bot.pinned, last: bot.lastActive })),
        new Map([...chats].map(([profile, rows]) => [shareOwnerKey({ profile }), rows])),
      ),
    [bots, chats, seen],
  )
  const found = matchShares(places, query)
  const groups = shareGroups(found, !!query.trim())
  return (
    <div className="share-places">
      <label className="search-field">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          data-focus
          placeholder={uiText('Search chats and Bots')}
          aria-label={uiText('Search chats and Bots')}
          value={query}
          maxLength={200}
          disabled={disabled}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && query.trim() && found[0]) {
              e.preventDefault()
              choose(found[0])
            }
            // The first Escape clears the search. The next one closes the review.
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              e.stopPropagation()
              search('')
            }
          }}
        />
      </label>
      <div className="share-list" role="group" aria-label={uiText('Send to')} aria-busy={loading}>
        {groups.map((group) => (
          <Section key={group.title} title={uiText(group.title)}>
            {group.rows.map((place) => {
              const bot = bots.find((row) => row.id === place.profile)!
              const title = place.chat ? place.title : uiText(place.title)
              const current = selected === place.key
              return (
                <Row
                  key={place.key}
                  current={current}
                  className="share-place"
                  action={disabled ? undefined : () => choose(place)}
                  leading={<Face bot={bot} size={32} still />}
                  detail={place.owner + (place.last && !place.fresh ? ' · ' + listTime(place.last) : '')}
                  right={
                    current ? (
                      <Check size={16} aria-hidden="true" />
                    ) : place.fresh ? (
                      <SquarePen size={16} className="muted" aria-hidden="true" />
                    ) : (
                      <span />
                    )
                  }
                >
                  {title}
                </Row>
              )
            })}
          </Section>
        ))}
        {!groups.length && (
          <p role="status" className="hint">
            {places.length
              ? uiText('No matching chats. Try another title or Bot name.')
              : uiText('No Bot here can take a share.')}
          </p>
        )}
        {loading && (
          <p role="status" className="hint">
            {uiText('Finding chats…')}
          </p>
        )}
      </div>
    </div>
  )
}
